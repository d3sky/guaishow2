let serialPort = null;
let serialReader = null;
let serialWriter = null;
let serialReadBuffer = [];
let selectingSerialPort = false;
let productId = "Generic";
let rtsAsserted = false;
let goSerialEventsBound = false;
let relativeMouseEnabled = false;
let relativeMouseSensitivity = 1.0;
let ctrlCmdSwapEnabled = false;
let stackKeysEnabled = true;
let stackKeyToggleCode = 'ShiftRight';
let stackKeyLongPressMs = 1000;
let invertScrollEnabled = false;
let scrollSensitivity = 2;
let askOnPasteEnabled = true;
let audioEnabled = true;
let extraGain = 1.0;
let showLocalCursor = true;
let circleCursorEnabled = true;
let imageSharpeningEnabled = false;
let captureResolutionOverride = 'auto';
let captureFrameRateOverride = 'auto';
let captureModeUiSilent = false;
let videoCaptureOngoing = true;
let videoDeviceOverride = 'auto';
let pendingVideoDeviceId = 'auto';
let videoDevicePreviewStream = null;
let videoPreviewStatusKey = '';
(function () {
    'use strict';
    const byId = (id) => document.getElementById(id);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const i18nText = (key, fallback) => (window.I18N ? window.I18N.t(key) : fallback);
    function notify(message, extra) {
        if (typeof window.$ !== 'function') return;
        window.$('body').toast(Object.assign({ message: message }, extra || {}));
    }
    function rawToast(options) {
        if (typeof window.$ !== 'function') return;
        window.$.toast(options);
    }
    function saveSettingsIfAvailable() {
        if (typeof window.saveSettingsToLocalStorage === 'function') {
            window.saveSettingsToLocalStorage();
        }
    }
    const HID_SERIAL_FILTERS = [{ usbVendorId: 6790, usbProductId: 29987 }];
    const LAST_PORT_KEY = 'usb_kvm_last_serial_port';
    function isUsbKvmSerialPort(port) {
        if (port && port._go) return true; 
        try {
            const info = port && port.getInfo ? port.getInfo() : null;
            if (!info) return false;
            return Number(info.usbVendorId) === 6790 && Number(info.usbProductId) === 29987;
        } catch (_) {
            return false;
        }
    }
    function getSavedSerialPortPath() {
        try {
            const raw = localStorage.getItem(LAST_PORT_KEY);
            if (!raw) return '';
            if (raw.charAt(0) === '{') {
                const parsed = JSON.parse(raw);
                return (parsed && parsed.path) ? String(parsed.path) : '';
            }
            return String(raw);
        } catch (_) {
            return '';
        }
    }
    function saveLastSerialPortPath(path) {
        if (!path) return;
        try {
            localStorage.setItem(LAST_PORT_KEY, JSON.stringify({ path: String(path) }));
        } catch (_) {}
    }
    function clearLastSerialPortPath() {
        try {
            localStorage.removeItem(LAST_PORT_KEY);
        } catch (_) {}
    }
    function hasGoSerialBackend() {
        return !!(window.go && window.go.main && window.go.main.App &&
            typeof window.go.main.App.ListSerialPorts === 'function');
    }
    function decodeGoSerialPayload(payload) {
        if (!payload) return null;
        if (payload instanceof Uint8Array) return payload;
        if (Array.isArray(payload)) return new Uint8Array(payload);
        if (typeof payload === 'string') {
            try {
                const binary = atob(payload);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                return bytes;
            } catch (_) {
                return null;
            }
        }
        return null;
    }
    function bindGoSerialEvents() {
        if (goSerialEventsBound || !hasGoSerialBackend() ||
            !window.runtime || typeof window.runtime.EventsOn !== 'function') {
            return;
        }
        goSerialEventsBound = true;
        window.runtime.EventsOn('serial:data', (payload) => {
            const bytes = decodeGoSerialPayload(payload);
            if (!bytes || !bytes.length) return;
            for (let i = 0; i < bytes.length; i++) serialReadBuffer.push(bytes[i]);
        });
    }
    function getSelectedBaudrate() {
        const checked = document.querySelector('input[name="baudrate"]:checked');
        return checked ? parseInt(checked.value) : 115200;
    }
    function updateSelectedPortDisplay(port) {
        const label = byId('uk-selected-port');
        if (!label) return;
        if (port && port._go) {
            label.textContent = port.path || i18nText('menu.connected', '已连接');
        } else if (port && port.getInfo) {
            const info = port.getInfo();
            label.textContent = 'VID: ' + (info.usbVendorId || '-') + ', PID: ' + (info.usbProductId || '-');
        } else if (port) {
            label.textContent = i18nText('menu.connected', '已连接');
        } else {
            label.textContent = i18nText('menu.disconnected', '未连接');
        }
    }
    function updateRtsButton() {
        const btn = byId('uk-btn-toggle-rts');
        if (!btn) return;
        if (!serialPort) {
            rtsAsserted = false;
            btn.classList.add('disabled');
            btn.classList.remove('blue', 'negative');
            btn.textContent = 'USB→LOCAL';
            btn.title = 'USB 切换（需先连接串口）';
            return;
        }
        btn.classList.remove('disabled');
        if (rtsAsserted) {
            btn.classList.remove('blue');
            btn.classList.add('negative');
            btn.textContent = 'USB→TARGET';
            btn.title = 'USB端口已连接到被控端';
        } else {
            btn.classList.remove('negative');
            btn.classList.add('blue');
            btn.textContent = 'USB→LOCAL';
            btn.title = 'USB端口已连接回本地';
        }
    }
    async function toggleRts() {
        if (!serialPort) {
            notify('<i class="warning icon"></i> ' + I18N.t('serial.notConnected'));
            return;
        }
        try {
            const next = !rtsAsserted;
            if (serialPort._go) {
                await window.go.main.App.SerialSetRTS(next);
            } else {
                await serialPort.setSignals({ requestToSend: next });
            }
            rtsAsserted = next;
            updateRtsButton();
            notify('<i class="plug icon"></i> ' + (rtsAsserted ? 'USB→TARGET' : 'USB→LOCAL'));
        } catch (e) {
            console.error('Failed to set RTS:', e);
            notify('<i class="warning icon"></i> ' + I18N.t('serial.rtsFailed'));
        }
    }
    function serialPortLabel(port) {
        if (port && port._go) {
            return {
                title: port.path || port.name || I18N.t('serial.portFallback'),
                meta: (port.name && port.name !== port.path) ? port.name : I18N.t('serial.systemMeta')
            };
        }
        try {
            const info = port && port.getInfo ? port.getInfo() : {};
            const vid = info.usbVendorId != null ? '0x' + Number(info.usbVendorId).toString(16).toUpperCase() : null;
            const pid = info.usbProductId != null ? '0x' + Number(info.usbProductId).toString(16).toUpperCase() : null;
            if (vid || pid) {
                return {
                    title: I18N.t('serial.deviceTitle'),
                    meta: [vid ? 'VID ' + vid : null, pid ? 'PID ' + pid : null].filter(Boolean).join(' · ')
                };
            }
        } catch (_) {}
        return { title: I18N.t('serial.authorizedTitle'), meta: I18N.t('serial.clickToConnect') };
    }
    function hideSerialChooseModal() {
        const modal = byId('uk-serial-choose-modal');
        if (!modal) return;
        modal.style.display = 'none';
        modal.setAttribute('aria-hidden', 'true');
    }
    async function refreshSerialChooseList() {
        const list = byId('uk-serial-choose-list');
        const empty = byId('uk-serial-choose-empty');
        if (!list) return [];
        list.innerHTML = '';
        let ports = [];
        try {
            if (hasGoSerialBackend()) {
                const listed = await window.go.main.App.ListSerialPorts();
                ports = (listed || []).map((p) => ({
                    _go: true,
                    path: p.path || p.Path || '',
                    name: p.name || p.Name || p.path || p.Path || ''
                }));
            } else if (navigator.serial && navigator.serial.getPorts) {
                ports = (await navigator.serial.getPorts()).filter(isUsbKvmSerialPort);
            }
        } catch (e) {
            console.warn('list serial ports failed:', e);
        }
        if (!ports.length) {
            if (empty) empty.style.display = '';
            return ports;
        }
        if (empty) empty.style.display = 'none';
        ports.forEach((port, index) => {
            const label = serialPortLabel(port);
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'serial-choose-item';
            item.innerHTML =
                '<span class="serial-choose-item-icon"><i class="usb icon"></i></span>' +
                '<span class="serial-choose-item-body">' +
                    '<div class="serial-choose-item-title"></div>' +
                    '<div class="serial-choose-item-meta"></div>' +
                '</span>';
            item.querySelector('.serial-choose-item-title').textContent =
                label.title + (ports.length > 1 ? ' #' + (index + 1) : '');
            item.querySelector('.serial-choose-item-meta').textContent = label.meta;
            item.addEventListener('click', async () => {
                hideSerialChooseModal();
                await openSerialPortHandle(port);
            });
            list.appendChild(item);
        });
        return ports;
    }
    async function showSerialChooseModal() {
        const modal = byId('uk-serial-choose-modal');
        if (!modal) return requestSerialPortNative();
        bindGoSerialEvents();
        await refreshSerialChooseList();
        modal.style.display = 'flex';
        modal.setAttribute('aria-hidden', 'false');
    }
    async function openGoSerialPort(path) {
        bindGoSerialEvents();
        if (serialPort) await disconnectSerialPort({ clearSaved: false });
        const baudRate = getSelectedBaudrate();
        await window.go.main.App.SerialOpen(path, baudRate);
        await window.go.main.App.SerialSetRTS(false);
        serialPort = {
            _go: true,
            path: path,
            readable: {},
            writable: {},
            getInfo: () => ({ path: path }),
            setSignals: async ({ requestToSend }) => {
                await window.go.main.App.SerialSetRTS(!!requestToSend);
            },
            close: async () => {
                await window.go.main.App.SerialClose();
            }
        };
        serialReader = null;
        serialWriter = { write: async (data) => sendSerial(data) };
        rtsAsserted = false;
        saveLastSerialPortPath(path);
        updateSelectedPortDisplay(serialPort);
        updateRtsButton();
        const btn = byId('uk-select-serial-port');
        if (btn) btn.classList.add('negative');
        const icon = document.querySelector('#uk-select-serial-port i');
        if (icon) icon.className = 'unlink icon';
        const label = byId('uk-selected-port');
        if (label) label.textContent = path;
    }
    function announceRemoteHidInit() {
        rawToast({
            message: I18N.t('serial.initRemoteHid'),
            showProgress: 'bottom',
            classProgress: 'green',
            displayTime: 800
        });
    }
    async function openSerialPortHandle(port) {
        try {
            if (port && port._go) {
                await openGoSerialPort(port.path);
                setTimeout(async () => {
                    announceRemoteHidInit();
                    await controller.softReset();
                }, 100);
                return true;
            }
            if (serialPort) await disconnectSerialPort({ clearSaved: false });
            serialPort = port;
            await serialPort.open({ baudRate: getSelectedBaudrate() });
            serialReader = serialPort.readable.getReader();
            serialWriter = serialPort.writable.getWriter();
            await serialPort.setSignals({ requestToSend: false });
            rtsAsserted = false;
            saveLastSerialPortPath('web-serial');
            updateSelectedPortDisplay(serialPort);
            updateRtsButton();
            const btn = byId('uk-select-serial-port');
            if (btn) btn.classList.add('negative');
            const icon = document.querySelector('#uk-select-serial-port i');
            if (icon) icon.className = 'unlink icon';
            readSerialLoop();
            setTimeout(async () => {
                announceRemoteHidInit();
                await controller.softReset();
            }, 100);
            return true;
        } catch (e) {
            console.error('Failed to open serial port:', e);
            updateSelectedPortDisplay(null);
            updateRtsButton();
            if (e && e.name !== 'NotFoundError' && window.$) {
                notify('<i class="warning icon"></i> ' + I18N.t('serial.openFailed', {
                    error: (e && e.message) ? e.message : I18N.t('serial.retry')
                }), { class: 'warning' });
            }
            return false;
        } finally {
            selectingSerialPort = false;
        }
    }
    async function requestSerialPortNative() {
        if (hasGoSerialBackend()) {
            await refreshSerialChooseList();
            return false;
        }
        try {
            if (serialPort) await disconnectSerialPort();
            const port = await navigator.serial.requestPort({ filters: HID_SERIAL_FILTERS });
            if (!isUsbKvmSerialPort(port)) {
                try { if (port.forget) await port.forget(); } catch (_) {}
                throw new Error(I18N.t('serial.vidPidOnly'));
            }
            return openSerialPortHandle(port);
        } catch (e) {
            updateSelectedPortDisplay(null);
            updateRtsButton();
            selectingSerialPort = false;
            return false;
        }
    }
    async function requestSerialPort() {
        selectingSerialPort = true;
        await showSerialChooseModal();
    }
    function setupSerialChooseModal() {
        const cancelBtn = byId('uk-serial-choose-cancel-btn');
        const browseBtn = byId('uk-serial-choose-browse-btn');
        const modal = byId('uk-serial-choose-modal');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                hideSerialChooseModal();
                selectingSerialPort = false;
            });
        }
        if (browseBtn) {
            browseBtn.addEventListener('click', async () => {
                if (hasGoSerialBackend()) {
                    await refreshSerialChooseList();
                    return;
                }
                hideSerialChooseModal();
                await requestSerialPortNative();
            });
        }
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    hideSerialChooseModal();
                    selectingSerialPort = false;
                }
            });
        }
    }
    async function disconnectSerialPort(options) {
        const clearSaved = !options || options.clearSaved !== false;
        try {
            if (serialPort && serialPort._go) {
                await window.go.main.App.SerialClose();
            } else {
                if (serialReader) {
                    try { await serialReader.cancel(); } catch (_) {}
                    try { serialReader.releaseLock(); } catch (_) {}
                }
                if (serialWriter) {
                    try { serialWriter.releaseLock(); } catch (_) {}
                }
                if (serialPort && typeof serialPort.close === 'function') {
                    try { await serialPort.close(); } catch (_) {}
                }
            }
        } catch (_) {
        }
        serialPort = null;
        serialReader = null;
        serialWriter = null;
        if (clearSaved) clearLastSerialPortPath();
        updateSelectedPortDisplay(null);
        updateRtsButton();
    }
    async function tryAutoConnectLastSerialPort() {
        if (serialPort || selectingSerialPort) return false;
        const saved = getSavedSerialPortPath();
        if (!saved) return false;
        selectingSerialPort = true;
        try {
            if (hasGoSerialBackend()) {
                if (saved === 'web-serial') return false;
                const listed = await window.go.main.App.ListSerialPorts();
                const match = (listed || []).find((p) => {
                    const path = p.path || p.Path || '';
                    return String(path).toUpperCase() === String(saved).toUpperCase();
                });
                if (!match) {
                    clearLastSerialPortPath();
                    return false;
                }
                const path = match.path || match.Path;
                const opened = await openSerialPortHandle({
                    _go: true,
                    path: path,
                    name: match.name || match.Name || path
                });
                if (opened && window.$) {
                    notify('<i class="usb icon"></i> ' + I18N.t('serial.autoConnectedPath', { path: path }));
                }
                return !!opened;
            }
            if (navigator.serial && navigator.serial.getPorts) {
                const ports = (await navigator.serial.getPorts()).filter(isUsbKvmSerialPort);
                if (!ports.length) {
                    clearLastSerialPortPath();
                    return false;
                }
                const opened = await openSerialPortHandle(ports[0]);
                if (opened && window.$) {
                    notify('<i class="usb icon"></i> ' + I18N.t('serial.autoConnected'));
                }
                return !!opened;
            }
        } catch (e) {
            console.warn('auto-connect serial failed:', e);
            return false;
        } finally {
            selectingSerialPort = false;
        }
        return false;
    }
    async function readSerialLoop() {
        while (serialPort && serialReader) {
            try {
                const chunk = await serialReader.read();
                if (chunk.done) break;
                if (chunk.value) {
                    for (let i = 0; i < chunk.value.length; i++) serialReadBuffer.push(chunk.value[i]);
                }
            } catch (_) {
                break;
            }
        }
    }
    async function sendSerial(data) {
        if (serialPort && serialPort._go) {
            const bytes = data instanceof Uint8Array ? Array.from(data) : Array.from(new Uint8Array(data));
            await window.go.main.App.SerialWrite(bytes);
            return;
        }
        if (!serialWriter) throw new Error('Serial port not open');
        await serialWriter.write(data);
    }
    const HID_USAGE_BY_KEYCODE = {
        8: 0x2A, 9: 0x2B, 13: 0x28, 16: 0xE1, 17: 0xE0, 18: 0xE2, 19: 0x48, 20: 0x39,
        27: 0x29, 32: 0x2C, 33: 0x4B, 34: 0x4E, 35: 0x4D, 36: 0x4A, 37: 0x50, 38: 0x52,
        39: 0x4F, 40: 0x51, 44: 0x46, 45: 0x49, 46: 0x4C, 48: 0x27,
        59: 0x33, 61: 0x2E, 91: 0xE3, 92: 0xE7, 93: 0x65,
        96: 0x62, 97: 0x59, 98: 0x5A, 99: 0x5B, 100: 0x5C, 101: 0x5D, 102: 0x5E,
        103: 0x5F, 104: 0x60, 105: 0x61, 106: 0x55, 107: 0x57, 109: 0x56, 110: 0x63,
        111: 0x54, 144: 0x53, 145: 0x47, 146: 0x58, 173: 0x2D,
        186: 0x33, 187: 0x2E, 188: 0x36, 189: 0x2D, 190: 0x37, 191: 0x38, 192: 0x35,
        219: 0x2F, 220: 0x31, 221: 0x30, 222: 0x34
    };
    const MODIFIER_BITS = {
        17: [0x01, 0x10], 
        16: [0x02, 0x20], 
        18: [0x04, 0x40], 
        91: [0x08, 0x80], 
        92: [0x80, 0x80],
        93: [0x80, 0x80]
    };
    class HIDController {
        constructor() {
            this.hidState = {
                MouseButtons: 0x00,
                MousePosition: { x: 0, y: 0 },
                Modkey: 0x00,
                KeyboardButtons: [0, 0, 0, 0, 0, 0]
            };
            this.Config = {
                ScrollSensitivity: 1,
                AbsoluteMode: true
            };
            this._queue = Promise.resolve();
            this._lease = null;
            this._preferredModifierBits = {};
        }
        async runExclusive(task) {
            if (this._lease) throw new Error('HID link is busy');
            const lease = {};
            this._lease = lease;
            try {
                await this._queue;
                return await task(lease);
            } finally {
                this._lease = null;
            }
        }
        calcChecksum(bytes) {
            let sum = 0;
            for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xFF;
            return sum;
        }
        async softReset() {
            if (!serialPort || !serialPort.readable || !serialPort.writable) {
                throw new Error('Serial port not open');
            }
            const packet = [0x57, 0xAB, 0x00, 0x0F, 0x00, 0x00];
            packet[5] = this.calcChecksum(packet.slice(0, 5));
            await this.sendPacketAndWait(packet, 0x0F);
        }
        sendPacketAndWait(packet, replyCmd, lease) {
            if (this._lease && lease !== this._lease) {
                return Promise.resolve({ success: false, dropped: true });
            }
            const exec = () => this._exchange(packet, replyCmd);
            const result = this._queue.then(exec, exec);
            this._queue = result.catch(() => {});
            return result;
        }
        async _exchange(packet, replyCmd) {
            const timeoutMs = 300;
            const okByte = replyCmd | 0x80;
            const errByte = replyCmd | 0xC0;
            serialReadBuffer = [];
            await sendSerial(new Uint8Array(packet));
            const started = Date.now();
            while (Date.now() - started < timeoutMs) {
                const buf = serialReadBuffer;
                if (buf.length >= 7) {
                    for (let i = 0; i <= buf.length - 7; i++) {
                        if (buf[i] !== 0x57 || buf[i + 1] !== 0xAB || buf[i + 2] !== 0x00) continue;
                        const cmd = buf[i + 3];
                        const len = buf[i + 4];
                        const total = 5 + len + 1;
                        if (i + total > buf.length) continue;
                        const last = i + total - 1;
                        if (buf[last] !== this.calcChecksum(buf.slice(i, last))) continue;
                        if (cmd === okByte) {
                            const data = buf.slice(i + 5, i + 5 + len);
                            buf.splice(0, i + total);
                            return { success: true, data: data };
                        }
                        if (cmd === errByte) {
                            const code = len > 0 ? buf[i + 5] : 0xFF;
                            buf.splice(0, i + total);
                            throw new Error('HID command error: 0x' + code.toString(16));
                        }
                    }
                }
                await sleep(5);
            }
            serialReadBuffer = [];
            return { success: false, timeout: true };
        }
        _portReady() {
            return !!(serialPort && serialPort.readable && serialPort.writable);
        }
        async MouseMoveAbsolute(xLSB, xMSB, yLSB, yMSB) {
            if (!this._portReady()) return;
            const packet = [
                0x57, 0xAB, 0x00, 0x04, 0x07, 0x02,
                this.hidState.MouseButtons,
                xLSB, xMSB, yLSB, yMSB,
                0x00, 0x00
            ];
            packet[12] = this.calcChecksum(packet.slice(0, 12));
            await this.sendPacketAndWait(packet, 0x04);
        }
        async MouseMoveRelative(dx, dy, wheel) {
            if (!this._portReady()) return;
            if (dx === 0x80) dx = 0x81;
            if (dy === 0x80) dy = 0x81;
            const packet = [
                0x57, 0xAB, 0x00, 0x05, 0x05, 0x01,
                this.hidState.MouseButtons,
                dx, dy, wheel, 0x00
            ];
            packet[10] = this.calcChecksum(packet.slice(0, 10));
            await this.sendPacketAndWait(packet, 0x05);
        }
        async _freshMouseReport() {
            if (this.Config.AbsoluteMode) {
                const pos = this.hidState.MousePosition;
                await this.MouseMoveAbsolute(pos.x & 0xFF, (pos.x >> 8) & 0xFF,
                    pos.y & 0xFF, (pos.y >> 8) & 0xFF);
            } else {
                await this.MouseMoveRelative(0, 0, 0);
            }
        }
        async MouseButtonPress(button) {
            if (button === 0x01) this.hidState.MouseButtons |= 0x01;
            else if (button === 0x02) this.hidState.MouseButtons |= 0x02;
            else if (button === 0x03) this.hidState.MouseButtons |= 0x04;
            else throw new Error('invalid opcode for mouse button press');
            await this._freshMouseReport();
        }
        async MouseButtonRelease(button) {
            if (button === 0x00) this.hidState.MouseButtons = 0x00;
            else if (button === 0x01) this.hidState.MouseButtons &= ~0x01;
            else if (button === 0x02) this.hidState.MouseButtons &= ~0x02;
            else if (button === 0x03) this.hidState.MouseButtons &= ~0x04;
            else throw new Error('invalid opcode for mouse button release');
            await this._freshMouseReport();
        }
        async MouseScroll(tilt) {
            if (tilt === 0) return;
            const wheel = tilt < 0
                ? this.Config.ScrollSensitivity
                : 0xFF - this.Config.ScrollSensitivity;
            await this.MouseMoveRelative(0, 0, wheel);
        }
        modifierBitFor(keycode, isRight) {
            const pair = MODIFIER_BITS[keycode];
            if (!pair) return 0;
            return isRight ? pair[1] : pair[0];
        }
        _modifierFamilyBits(keycode) {
            const pair = MODIFIER_BITS[keycode];
            return pair ? (pair[0] | pair[1]) : 0;
        }
        _modifierFamily(keycode) {
            if (keycode === 17) return 'ctrl';
            if (keycode === 16) return 'shift';
            if (keycode === 18) return 'alt';
            if (keycode === 91 || keycode === 92 || keycode === 93) return 'gui';
            return '';
        }
        syncModifiersFromEvent(e) {
            const families = [
                { flag: 'ctrlKey', code: 17 },
                { flag: 'shiftKey', code: 16 },
                { flag: 'altKey', code: 18 },
                { flag: 'metaKey', code: 91 }
            ];
            const altGraph = typeof e.getModifierState === 'function' && e.getModifierState('AltGraph');
            let modkey = this.hidState.Modkey;
            for (const fam of families) {
                if (fam.flag === 'altKey' && altGraph) continue;
                const hidCode = swapCtrlCmd(fam.code);
                const owned = this._modifierFamilyBits(hidCode);
                if (!owned) continue;
                if (e[fam.flag]) {
                    if ((modkey & owned) === 0) {
                        modkey |= (this._preferredModifierBits || {})[this._modifierFamily(hidCode)] ||
                            MODIFIER_BITS[hidCode][0] || owned;
                    }
                } else {
                    modkey &= ~owned;
                }
            }
            if (modkey === this.hidState.Modkey) return false;
            this.hidState.Modkey = modkey;
            return true;
        }
        async SetModifierKey(keycode, isRight) {
            const bit = this.modifierBitFor(keycode, isRight);
            if (!bit) throw new Error('Not a modifier key');
            const family = this._modifierFamily(keycode);
            if (family) this._preferredModifierBits[family] = bit;
            this.hidState.Modkey |= bit;
            await this.keyboardSendKeyCombinations();
        }
        async UnsetModifierKey(keycode, isRight) {
            const bit = this.modifierBitFor(keycode, isRight);
            if (!bit) throw new Error('Not a modifier key');
            this.hidState.Modkey &= ~bit;
            await this.keyboardSendKeyCombinations();
        }
        async ReleaseAllKeys() {
            const held = this.hidState.Modkey !== 0 ||
                this.hidState.KeyboardButtons.some((v) => v !== 0);
            if (!held) return;
            this.hidState.Modkey = 0;
            this.hidState.KeyboardButtons = [0, 0, 0, 0, 0, 0];
            if (!this._portReady()) return;
            try {
                await this.keyboardSendKeyCombinations();
            } catch (_) {}
        }
        async SendKeyboardPress(keycode) {
            const usage = this.javaScriptKeycodeToHIDOpcode(keycode);
            if (usage === 0x00) throw new Error('Unsupported keycode: ' + keycode);
            const keys = this.hidState.KeyboardButtons;
            if (keys.indexOf(usage) !== -1) return;
            const slot = keys.indexOf(0x00);
            if (slot === -1) throw new Error('No space left in keyboard state to press key: ' + keycode);
            keys[slot] = usage;
            await this.keyboardSendKeyCombinations();
        }
        async SendKeyboardRelease(keycode) {
            const usage = this.javaScriptKeycodeToHIDOpcode(keycode);
            if (usage === 0x00) throw new Error('Unsupported keycode: ' + keycode);
            const keys = this.hidState.KeyboardButtons;
            const slot = keys.indexOf(usage);
            if (slot === -1) return;
            keys[slot] = 0x00;
            await this.keyboardSendKeyCombinations();
        }
        async keyboardSendKeyCombinations() {
            const packet = [0x57, 0xAB, 0x00, 0x02, 0x08, this.hidState.Modkey, 0x00,
                0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
            for (let i = 0; i < 6; i++) {
                packet[7 + i] = this.hidState.KeyboardButtons[i] || 0x00;
            }
            packet[13] = this.calcChecksum(packet.slice(0, 13));
            await this.sendPacketAndWait(packet, 0x02);
        }
        javaScriptKeycodeToHIDOpcode(keycode) {
            if (keycode >= 65 && keycode <= 90) return keycode - 65 + 0x04;      
            if (keycode >= 49 && keycode <= 57) return keycode - 49 + 0x1E;      
            if (keycode >= 112 && keycode <= 123) return keycode - 112 + 0x3A;   
            return HID_USAGE_BY_KEYCODE[keycode] || 0x00;
        }
    }
    const controller = new HIDController();
    const touchLayer = document.getElementById('uk-touchscreen');
    function resizeTouchscreenToVideo() {
        const video = byId('uk-video');
        const layer = byId('uk-touchscreen');
        if (!video || !layer) return;
        const rect = video.getBoundingClientRect();
        const resolution = getResolutionFromCurrentStream();
        let aspect = 16 / 9;
        if (resolution && resolution.width && resolution.height) {
            aspect = resolution.width / resolution.height;
        }
        let width;
        let height;
        let left;
        let top;
        if (rect.width / rect.height > aspect) {
            height = rect.height;
            width = rect.height * aspect;
            left = rect.left + (rect.width - width) / 2;
            top = rect.top;
        } else {
            width = rect.width;
            height = rect.width / aspect;
            left = rect.left;
            top = rect.top + (rect.height - height) / 2;
        }
        layer.style.position = 'absolute';
        layer.style.left = left + 'px';
        layer.style.top = top + 'px';
        layer.style.width = width + 'px';
        layer.style.height = height + 'px';
        layer.width = width;
        layer.height = height;
    }
    const mousePump = { active: false, absPending: false, dx: 0, dy: 0 };
    const toSignedByte = (v) => Math.max(-127, Math.min(127, v));
    async function flushMouseMoves() {
        if (mousePump.active) return;
        mousePump.active = true;
        try {
            while (mousePump.absPending || mousePump.dx || mousePump.dy) {
                if (mousePump.absPending) {
                    mousePump.absPending = false;
                    const pos = controller.hidState.MousePosition;
                    await controller.MouseMoveAbsolute(
                        pos.x & 0xFF, (pos.x >> 8) & 0xFF, pos.y & 0xFF, (pos.y >> 8) & 0xFF);
                } else {
                    const dx = toSignedByte(mousePump.dx);
                    const dy = toSignedByte(mousePump.dy);
                    mousePump.dx -= dx;
                    mousePump.dy -= dy;
                    await controller.MouseMoveRelative(dx < 0 ? 256 + dx : dx, dy < 0 ? 256 + dy : dy, 0);
                }
            }
        } finally {
            mousePump.active = false;
        }
    }
    function bindPointerEvents() {
        touchLayer.addEventListener('mousedown', async (e) => {
            if (e.button === 0) await controller.MouseButtonPress(0x01);
            else if (e.button === 2) await controller.MouseButtonPress(0x02);
            else if (e.button === 1) await controller.MouseButtonPress(0x03);
        });
        touchLayer.addEventListener('mouseup', async (e) => {
            if (e.button === 0) await controller.MouseButtonRelease(0x01);
            else if (e.button === 2) await controller.MouseButtonRelease(0x02);
            else if (e.button === 1) await controller.MouseButtonRelease(0x03);
        });
        touchLayer.addEventListener('mousemove', (e) => {
            if (controller.Config.AbsoluteMode) {
                const rect = touchLayer.getBoundingClientRect();
                const fx = (e.clientX - rect.left) / rect.width;
                const fy = (e.clientY - rect.top) / rect.height;
                controller.hidState.MousePosition.x = Math.round(fx * 4095);
                controller.hidState.MousePosition.y = Math.round(fy * 4095);
                mousePump.absPending = true;
            } else {
                mousePump.dx = Math.max(-1024, Math.min(1024,
                    mousePump.dx + Math.round(e.movementX * relativeMouseSensitivity)));
                mousePump.dy = Math.max(-1024, Math.min(1024,
                    mousePump.dy + Math.round(e.movementY * relativeMouseSensitivity)));
            }
            flushMouseMoves().catch(() => {});
        });
        touchLayer.addEventListener('contextmenu', (e) => e.preventDefault());
        touchLayer.addEventListener('wheel', async (e) => {
            e.preventDefault();
            let tilt = e.deltaY > 0 ? scrollSensitivity : -scrollSensitivity;
            if (invertScrollEnabled) tilt = -tilt;
            await controller.MouseScroll(tilt);
        });
        touchLayer.addEventListener('click', () => {
            if (!controller.Config.AbsoluteMode && document.pointerLockElement !== touchLayer) {
                touchLayer.requestPointerLock();
            }
        });
        touchLayer.addEventListener('click', () => {
            if (!serialPort && !selectingSerialPort) {
                selectingSerialPort = true;
                requestSerialPort();
            }
        });
    }
    function swapCtrlCmd(keyCode) {
        if (!ctrlCmdSwapEnabled) return keyCode;
        if (keyCode === 17) return 91;
        if (keyCode === 91 || keyCode === 92 || keyCode === 93) return 17;
        return keyCode;
    }
    function isModifierKeyEvent(e) {
        return e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' ||
            e.key === 'Meta' || e.key === 'OS' ||
            e.code === 'MetaLeft' || e.code === 'MetaRight' ||
            e.code === 'OSLeft' || e.code === 'OSRight';
    }
    function modifierKeyCodeFromEvent(e) {
        if (e.code === 'MetaRight' || e.code === 'OSRight') return 92;
        if (e.code === 'MetaLeft' || e.code === 'OSLeft') return 91;
        if (e.key === 'Meta' || e.key === 'OS') {
            return (e.keyCode === 92 || e.keyCode === 93) ? 92 : 91;
        }
        return e.keyCode;
    }
    function isModifierKeyName(key) {
        return key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta' || key === 'OS';
    }
    function isTypingInInput(e) {
        const target = e.target;
        if (!target) return false;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target.isContentEditable;
    }
    function isRightHandLocation(location) {
        return location === 2; 
    }
    function escapeHtml(value) {
        const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
        return String(value).replace(/[&<>"']/g, (ch) => entities[ch]);
    }
    const MAX_STACKED_REGULAR_KEYS = 6;
    const stackState = {
        active: false,
        keys: [],              
        toggleDown: false,
        holdTimer: null,
        enteredByHold: false,
        modifierForwarded: false,
        forwardInfo: null      
    };
    function formatStackKeyLabel(e) {
        const right = isRightHandLocation(e.location);
        switch (e.key) {
            case 'Control': return right ? 'RCtrl' : 'Ctrl';
            case 'Shift': return right ? 'RShift' : 'Shift';
            case 'Alt': return right ? 'RAlt' : 'Alt';
            case 'Meta':
            case 'OS': return right ? 'RWin' : 'Win';
            case ' ': return 'Space';
            case 'Delete': return 'Del';
            case 'Escape': return 'Esc';
            case 'Enter': return 'Enter';
            case 'Tab': return 'Tab';
            case 'Backspace': return 'Bksp';
            case 'ArrowUp': return '↑';
            case 'ArrowDown': return '↓';
            case 'ArrowLeft': return '←';
            case 'ArrowRight': return '→';
        }
        if (typeof e.key === 'string' && e.key.length === 1) return e.key.toUpperCase();
        return e.key;
    }
    function renderStackedKeys() {
        const host = byId('uk-stacked-keys-display');
        if (!host) return;
        const chips = stackState.keys.length
            ? stackState.keys.map((k) => '<span class="stacked-key-chip">' + escapeHtml(k.label) + '</span>').join('')
            : '<span class="stacked-keys-empty">' + I18N.t('stacked.empty') + '</span>';
        host.innerHTML =
            '<div class="stacked-keys-title"><span class="dot"></span> ' + I18N.t('stacked.title') + '</div>' +
            '<div class="stacked-keys-chips">' + chips + '</div>' +
            '<div class="stacked-keys-hint">' + I18N.t('stacked.hint') + '</div>';
    }
    function showStackTrigger(duration) {
        const indicator = byId('uk-stack-trigger-indicator');
        if (!indicator) return;
        const bar = indicator.querySelector('.fill');
        indicator.style.display = 'block';
        if (!bar) return;
        bar.style.transition = 'none';
        bar.style.width = '0%';
        void bar.offsetWidth; 
        bar.style.transition = 'width ' + duration + 'ms linear';
        bar.style.width = '100%';
    }
    function hideStackTrigger() {
        const indicator = byId('uk-stack-trigger-indicator');
        if (!indicator) return;
        const bar = indicator.querySelector('.fill');
        indicator.style.display = 'none';
        if (bar) {
            bar.style.transition = 'none';
            bar.style.width = '0%';
        }
    }
    function enterStackMode() {
        stackState.active = true;
        stackState.keys = [];
        renderStackedKeys();
        const host = byId('uk-stacked-keys-display');
        if (host) host.style.display = 'flex';
    }
    async function exitStackMode(send) {
        const keys = stackState.keys.slice();
        stackState.active = false;
        stackState.keys = [];
        stackState.enteredByHold = false;
        const host = byId('uk-stacked-keys-display');
        if (host) host.style.display = 'none';
        if (send && keys.length) await sendStackedKeys(keys);
    }
    function addStackedKey(e) {
        const modifier = isModifierKeyName(e.key);
        if (!modifier) {
            const regular = stackState.keys.filter((k) => !k.isModifier).length;
            if (regular >= MAX_STACKED_REGULAR_KEYS) {
                notify('<i class="exclamation triangle icon"></i> ' +
                    I18N.t('stacked.limit', { count: MAX_STACKED_REGULAR_KEYS }), { class: 'warning' });
                return;
            }
        }
        stackState.keys.push({
            keyCode: modifier ? modifierKeyCodeFromEvent(e) : e.keyCode,
            location: e.location,
            isModifier: modifier,
            label: formatStackKeyLabel(e)
        });
        renderStackedKeys();
    }
    function undoStackedKey() {
        stackState.keys.pop();
        renderStackedKeys();
    }
    async function sendStackedKeys(keys) {
        if (!controller) return;
        const modifiers = keys.filter((k) => k.isModifier);
        const regular = keys.filter((k) => !k.isModifier).slice(0, MAX_STACKED_REGULAR_KEYS);
        const pressedModifiers = [];
        const pressedRegular = [];
        try {
            for (const mod of modifiers) {
                const code = swapCtrlCmd(mod.keyCode);
                const right = isRightHandLocation(mod.location);
                await controller.SetModifierKey(code, right);
                pressedModifiers.push({ code: code, right: right });
            }
            for (const key of regular) {
                await controller.SendKeyboardPress(key.keyCode);
                pressedRegular.push(key);
            }
            await sleep(50); 
        } catch (err) {
            console.error('Failed to send stacked keys:', err);
        } finally {
            for (let i = pressedRegular.length - 1; i >= 0; i--) {
                await controller.SendKeyboardRelease(pressedRegular[i].keyCode).catch(() => {});
            }
            for (let i = pressedModifiers.length - 1; i >= 0; i--) {
                await controller.UnsetModifierKey(pressedModifiers[i].code, pressedModifiers[i].right).catch(() => {});
            }
        }
    }
    async function forwardToggleKeyTap(e) {
        if (!controller) return;
        try {
            if (isModifierKeyName(e.key)) {
                const right = isRightHandLocation(e.location);
                const code = swapCtrlCmd(modifierKeyCodeFromEvent(e));
                await controller.SetModifierKey(code, right);
                await controller.UnsetModifierKey(code, right);
            } else {
                await controller.SendKeyboardPress(e.keyCode);
                await controller.SendKeyboardRelease(e.keyCode);
            }
        } catch (_) {
        }
    }
    function handleStackKeydown(e) {
        if (!stackKeysEnabled) return false;
        if (e.code === stackKeyToggleCode) {
            e.preventDefault();
            if (stackState.toggleDown) return true; 
            stackState.toggleDown = true;
            if (!stackState.active && stackKeyLongPressMs > 0) {
                if (isModifierKeyName(e.key) && controller) {
                    stackState.modifierForwarded = true;
                    stackState.forwardInfo = {
                        keyCode: modifierKeyCodeFromEvent(e),
                        isRight: isRightHandLocation(e.location)
                    };
                    controller.SetModifierKey(
                        swapCtrlCmd(stackState.forwardInfo.keyCode), stackState.forwardInfo.isRight
                    ).catch(() => {});
                }
                showStackTrigger(stackKeyLongPressMs);
                stackState.holdTimer = setTimeout(() => {
                    stackState.holdTimer = null;
                    hideStackTrigger();
                    if (stackState.modifierForwarded && controller) {
                        controller.UnsetModifierKey(
                            swapCtrlCmd(stackState.forwardInfo.keyCode), stackState.forwardInfo.isRight
                        ).catch(() => {});
                        stackState.modifierForwarded = false;
                    }
                    enterStackMode();
                    stackState.enteredByHold = true;
                }, stackKeyLongPressMs);
            }
            return true;
        }
        if (stackState.active) {
            e.preventDefault();
            if (e.repeat) return true;
            if (e.key === 'Escape') exitStackMode(false);
            else if (e.key === 'Backspace') undoStackedKey();
            else addStackedKey(e);
            return true;
        }
        return false;
    }
    function handleStackKeyup(e) {
        if (!stackKeysEnabled) return false;
        if (e.code === stackKeyToggleCode) {
            e.preventDefault();
            stackState.toggleDown = false;
            if (stackState.holdTimer) {
                clearTimeout(stackState.holdTimer);
                stackState.holdTimer = null;
            }
            hideStackTrigger();
            if (stackState.active) {
                if (stackState.enteredByHold) {
                    stackState.enteredByHold = false;
                } else {
                    exitStackMode(true);
                }
            } else if (stackKeyLongPressMs === 0) {
                enterStackMode();
            } else if (stackState.modifierForwarded) {
                if (controller) {
                    controller.UnsetModifierKey(
                        swapCtrlCmd(stackState.forwardInfo.keyCode), stackState.forwardInfo.isRight
                    ).catch(() => {});
                }
                stackState.modifierForwarded = false;
            } else {
                forwardToggleKeyTap(e);
            }
            return true;
        }
        if (stackState.active) {
            e.preventDefault();
            return true; 
        }
        return false;
    }
    function setStackKeysEnabled(enabled) {
        stackKeysEnabled = !!enabled;
        if (stackKeysEnabled) return;
        if (stackState.holdTimer) {
            clearTimeout(stackState.holdTimer);
            stackState.holdTimer = null;
        }
        hideStackTrigger();
        if (stackState.active) exitStackMode(false);
        stackState.toggleDown = false;
        stackState.modifierForwarded = false;
    }
    function setStackKeyToggle(code) {
        if (typeof code === 'string' && code.length > 0) stackKeyToggleCode = code;
        if (stackState.active) exitStackMode(false);
    }
    function setStackKeyLongPress(seconds) {
        let s = parseFloat(seconds);
        if (isNaN(s) || s < 0) s = 0;
        stackKeyLongPressMs = Math.round(s * 1000);
    }
    function releaseKeysOnBlur() {
        if (controller) controller.ReleaseAllKeys();
    }
    function bindKeyboardEvents() {
        window.addEventListener('keydown', async (e) => {
            if (isTypingInInput(e)) return;
            if (handleStackKeydown(e)) return;
            if ((e.ctrlKey || e.metaKey) && e.key === 'v') return;
            try {
                e.preventDefault();
                if (isModifierKeyEvent(e)) {
                    await controller.SetModifierKey(
                        swapCtrlCmd(modifierKeyCodeFromEvent(e)), isRightHandLocation(e.location));
                } else {
                    controller.syncModifiersFromEvent(e);
                    await controller.SendKeyboardPress(e.keyCode);
                }
            } catch (_) {
            }
        });
        window.addEventListener('keyup', async (e) => {
            const modifierEvent = isModifierKeyEvent(e);
            const typing = isTypingInInput(e);
            if (typing && !modifierEvent) return;
            if (!typing && handleStackKeyup(e)) return;
            if ((e.ctrlKey || e.metaKey) && e.key === 'v') return;
            try {
                if (modifierEvent) {
                    await controller.UnsetModifierKey(
                        swapCtrlCmd(modifierKeyCodeFromEvent(e)), isRightHandLocation(e.location));
                } else if (!typing) {
                    controller.syncModifiersFromEvent(e);
                    await controller.SendKeyboardRelease(e.keyCode);
                }
                e.preventDefault();
            } catch (_) {
            }
        });
        window.addEventListener('blur', releaseKeysOnBlur);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) releaseKeysOnBlur();
        });
    }
    const DEFAULT_MODES = [
        { width: 1920, height: 1080, frameRate: 30 },
        { width: 1920, height: 1080, frameRate: 25 }
    ];
    const RESOLUTION_AUTO = 'auto';
    const FRAME_RATE_AUTO = 'auto';
    const CAPTURE_FRAME_RATE_DEFAULT = 30;
    const CAPTURE_RESOLUTIONS = [
        { id: '1920x1080', width: 1920, height: 1080, label: '1920×1080' },
        { id: '1600x1200', width: 1600, height: 1200, label: '1600×1200' },
        { id: '1280x1024', width: 1280, height: 1024, label: '1280×1024' },
        { id: '1280x960', width: 1280, height: 960, label: '1280×960' },
        { id: '1360x768', width: 1360, height: 768, label: '1360×768' },
        { id: '1280x720', width: 1280, height: 720, label: '1280×720' },
        { id: '800x600', width: 800, height: 600, label: '800×600' },
        { id: '720x576', width: 720, height: 576, label: '720×576' },
        { id: '720x480', width: 720, height: 480, label: '720×480' }
    ];
    const CAPTURE_FRAME_RATES = [60, 50, 30];
    function setCaptureResolutionOverride(value) {
        captureResolutionOverride = value || RESOLUTION_AUTO;
    }
    function getCaptureResolutionOverride() {
        return captureResolutionOverride;
    }
    function setCaptureFrameRateOverride(value) {
        if (value === FRAME_RATE_AUTO || value === '' || value == null) {
            captureFrameRateOverride = FRAME_RATE_AUTO;
            return;
        }
        const rate = parseInt(value, 10);
        captureFrameRateOverride = Number.isFinite(rate) ? rate : FRAME_RATE_AUTO;
    }
    function getCaptureFrameRateOverride() {
        return captureFrameRateOverride;
    }
    function findCaptureResolution(id) {
        return CAPTURE_RESOLUTIONS.find((item) => item.id === id) || null;
    }
    function parseCaptureModeValue(value) {
        if (!value || value === RESOLUTION_AUTO) {
            return { res: RESOLUTION_AUTO, fps: FRAME_RATE_AUTO };
        }
        const match = String(value).match(/^(\d+x\d+)@(\d+)$/i);
        if (!match) return { res: RESOLUTION_AUTO, fps: FRAME_RATE_AUTO };
        return { res: match[1].toLowerCase(), fps: parseInt(match[2], 10) };
    }
    function formatCaptureModeValue(res, fps) {
        if (!res || res === RESOLUTION_AUTO) return RESOLUTION_AUTO;
        const rate = (fps === FRAME_RATE_AUTO || fps == null || fps === '')
            ? CAPTURE_FRAME_RATE_DEFAULT
            : parseInt(fps, 10);
        if (!Number.isFinite(rate)) return RESOLUTION_AUTO;
        return res + '@' + rate;
    }
    function getCaptureModeValue() {
        return formatCaptureModeValue(captureResolutionOverride, captureFrameRateOverride);
    }
    function applyCaptureModeValue(value) {
        const parsed = parseCaptureModeValue(value);
        setCaptureResolutionOverride(parsed.res);
        setCaptureFrameRateOverride(parsed.fps);
    }
    function isCaptureResolutionSet() {
        return !!captureResolutionOverride && captureResolutionOverride !== RESOLUTION_AUTO;
    }
    function optionValues(select) {
        return Array.from(select.options).map((o) => o.value);
    }
    function populateCaptureModeDropdown() {
        const select = byId('uk-capture-mode-dropdown');
        if (!select) return;
        const previous = select.value || getCaptureModeValue();
        select.innerHTML = '';
        const auto = document.createElement('option');
        auto.value = RESOLUTION_AUTO;
        auto.textContent = I18N.t('settings.display.auto');
        select.appendChild(auto);
        for (const res of CAPTURE_RESOLUTIONS) {
            for (const fps of CAPTURE_FRAME_RATES) {
                const option = document.createElement('option');
                option.value = res.id + '@' + fps;
                option.textContent = res.label + '@' + fps;
                select.appendChild(option);
            }
        }
        const wanted = optionValues(select).includes(previous) ? previous : getCaptureModeValue();
        select.value = optionValues(select).includes(wanted) ? wanted : RESOLUTION_AUTO;
    }
    function syncCaptureModeDropdownUi() {
        const select = byId('uk-capture-mode-dropdown');
        if (!select) return;
        if (isCaptureResolutionSet() && captureFrameRateOverride === FRAME_RATE_AUTO) {
            setCaptureFrameRateOverride(CAPTURE_FRAME_RATE_DEFAULT);
        }
        if (select.options.length < 2) populateCaptureModeDropdown();
        const value = getCaptureModeValue();
        if (!optionValues(select).includes(value)) populateCaptureModeDropdown();
        select.value = optionValues(select).includes(value) ? value : RESOLUTION_AUTO;
        if (typeof window.$ === 'function') {
            const $select = window.$('#uk-capture-mode-dropdown');
            if ($select.data('module-dropdown')) $select.dropdown('set selected', select.value);
        }
    }
    function loadCaptureModeFromStorage() {
        try {
            const raw = localStorage.getItem('usb_kvm_settings');
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (!saved || saved.saveToLocalStorage === false) return;
            if (typeof saved.captureResolution === 'string') {
                setCaptureResolutionOverride(saved.captureResolution);
            }
            if (saved.captureFrameRate === FRAME_RATE_AUTO ||
                typeof saved.captureFrameRate === 'number' ||
                typeof saved.captureFrameRate === 'string') {
                setCaptureFrameRateOverride(saved.captureFrameRate);
            }
            if (isCaptureResolutionSet() && captureFrameRateOverride === FRAME_RATE_AUTO) {
                setCaptureFrameRateOverride(CAPTURE_FRAME_RATE_DEFAULT);
            }
        } catch (_) {
        }
    }
    function buildCaptureModeList() {
        const res = findCaptureResolution(captureResolutionOverride);
        const fpsOverride = captureFrameRateOverride !== FRAME_RATE_AUTO
            ? [parseInt(captureFrameRateOverride, 10)].filter(Number.isFinite)
            : null;
        if (!res && !fpsOverride) return DEFAULT_MODES.slice();
        const sizes = res
            ? [{ width: res.width, height: res.height }]
            : CAPTURE_RESOLUTIONS.map((item) => ({ width: item.width, height: item.height }));
        const rates = fpsOverride
            ? fpsOverride.concat([30, 60, 50, 25].filter((n) => !fpsOverride.includes(n)))
            : [30, 60, 50, 25];
        const modes = [];
        const seen = new Set();
        for (const size of sizes) {
            for (const rate of rates) {
                const key = size.width + 'x' + size.height + '@' + rate;
                if (seen.has(key)) continue;
                seen.add(key);
                modes.push({ width: size.width, height: size.height, frameRate: rate });
            }
        }
        return modes;
    }
    async function requestMediaDevicePermission() {
        const attempts = [
            { video: true, audio: true },
            { video: true },
            { audio: true }
        ];
        let lastError = null;
        for (const constraints of attempts) {
            try {
                const stream = await window.navigator.mediaDevices.getUserMedia(constraints);
                for (const track of stream.getTracks()) track.stop();
                return;
            } catch (e) {
                lastError = e;
                console.warn('Media permission probe failed:', constraints, e && e.message ? e.message : e);
            }
        }
        if (lastError) throw lastError;
    }
    function isLinuxChromium() {
        const ua = navigator.userAgent;
        return /Linux/.test(ua) && /Chrome\//.test(ua) && !/Android/.test(ua);
    }
    const MATCH_TIERS = ['exact', 'pid', 'any'];
    function findDevice(devices, kind, vid, pid, tier) {
        if (tier === 'any' && !isLinuxChromium()) return null;
        const suffix = ('(' + vid + ':' + pid + ')').toLowerCase();
        const pidText = pid.toLowerCase();
        for (const device of devices) {
            if (device.kind !== kind) continue;
            const label = (device.label || '').toLowerCase().trimEnd();
            if (tier === 'exact') {
                if (label.endsWith(suffix)) return device;
            } else if (tier === 'pid') {
                if (label.includes(pidText)) return device;
            } else if (tier === 'any') {
                return device;
            }
        }
        return null;
    }
    const SUPPORTED_CAPTURE_CARDS = [
        { vid: '534d', pid: '2109', product: 'usb_kvm Original' },
        { vid: '345f', pid: '2109', product: 'usb_kvm Gen2' }
    ];
    function autoDetectCaptureDevices(devices) {
        for (const tier of MATCH_TIERS) {
            for (const card of SUPPORTED_CAPTURE_CARDS) {
                const video = findDevice(devices, 'videoinput', card.vid, card.pid, tier);
                const audio = findDevice(devices, 'audioinput', card.vid, card.pid, tier);
                if (video && audio) {
                    console.log('Found video device with VID:PID ' + card.vid + ':' + card.pid +
                        ' (matched by ' + tier + ')');
                    return {
                        videoDevice: video,
                        audioDevice: audio,
                        fuzzyMatch: tier !== 'exact',
                        product: card.product
                    };
                }
            }
        }
        return { videoDevice: null, audioDevice: null, fuzzyMatch: false, product: null };
    }
    function setVideoDeviceOverride(deviceId) {
        videoDeviceOverride = deviceId || RESOLUTION_AUTO;
        pendingVideoDeviceId = videoDeviceOverride;
    }
    function getVideoDeviceOverride() {
        return videoDeviceOverride;
    }
    function loadVideoDeviceOverrideFromStorage() {
        try {
            const raw = localStorage.getItem('usb_kvm_settings');
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (saved && saved.saveToLocalStorage !== false && typeof saved.videoDeviceOverride === 'string') {
                setVideoDeviceOverride(saved.videoDeviceOverride);
            }
        } catch (_) {
        }
    }
    function findDeviceById(devices, kind, deviceId) {
        return devices.find((d) => d.kind === kind && d.deviceId === deviceId) || null;
    }
    function stopCurrentStream() {
        if (window.currentStream) {
            for (const track of window.currentStream.getTracks()) track.stop();
            window.currentStream = null;
        }
        if (window.currentAudioStream) {
            for (const track of window.currentAudioStream.getTracks()) track.stop();
            window.currentAudioStream = null;
        }
        if (window.kvmAudioContext) {
            window.kvmAudioContext.close().catch(() => {});
            window.kvmAudioContext = null;
            window.kvmGainNode = null;
        }
        const video = byId('uk-video');
        if (video) video.srcObject = null;
    }
    const SPLIT_WORKLET_SOURCE = [
        'class ChannelSplitter extends AudioWorkletProcessor {',
        '    process(inputs, outputs) {',
        '        const input = inputs[0] && inputs[0][0];',
        '        const out = outputs[0];',
        '        if (!input || !out) return true;',
        '        const left = out[0];',
        '        const right = out[1] || out[0];',
        '        for (let i = 0; i + 1 < input.length; i += 2) {',
        '            right[i] = input[i];',
        '            right[i + 1] = input[i];',
        '            left[i] = input[i + 1];',
        '            left[i + 1] = input[i + 1];',
        '        }',
        '        return true;',
        '    }',
        '}',
        'registerProcessor("split-processor", ChannelSplitter);'
    ].join('\n');
    let streamStartInProgress = false;
    async function startStream() {
        if (streamStartInProgress) {
            console.log('startStream() is already in progress, skipping duplicate call');
            return;
        }
        streamStartInProgress = true;
        try {
            await requestMediaDevicePermission();
            const devices = await window.navigator.mediaDevices.enumerateDevices();
            const detected = autoDetectCaptureDevices(devices);
            let videoDevice = detected.videoDevice;
            let audioDevice = detected.audioDevice;
            let fuzzyMatch = detected.fuzzyMatch;
            if (detected.product) productId = detected.product;
            if (videoDeviceOverride !== RESOLUTION_AUTO) {
                const chosen = findDeviceById(devices, 'videoinput', videoDeviceOverride);
                if (chosen) {
                    videoDevice = chosen;
                    fuzzyMatch = false;
                    console.log('Using manually selected video device: ' + (chosen.label || chosen.deviceId));
                } else {
                    console.warn('Manually selected video device is no longer available, falling back to auto detection');
                    notify('<i class="yellow warning sign icon"></i> ' + I18N.t('video.deviceUnavailable'));
                    setVideoDeviceOverride(RESOLUTION_AUTO);
                    refreshVideoDeviceSelector();
                }
            }
            if (!videoDevice) {
                console.error('MS2109 video device not found');
                notify('<i class="red exclamation triangle icon"></i> ' + I18N.t('settings.display.toast.noDevice'));
                console.log('Connected video devices:');
                devices.filter((d) => d.kind === 'videoinput')
                    .forEach((d) => console.log('- ' + d.label + ' (id: ' + d.deviceId + ')'));
                return;
            }
            if (!audioDevice) console.warn('MS2109 audio device not found');
            if (fuzzyMatch) {
                console.warn('Video/audio device VID:PID could not be confirmed from the device label (label was "' +
                    videoDevice.label + '"). Matched by fallback heuristic - this may not be the correct capture device.');
                notify('<i class="yellow warning sign icon"></i> ' + I18N.t('video.vidPidUncertain'));
            }
            stopCurrentStream();
            const modeList = buildCaptureModeList();
            console.log('Capture mode candidates: ' +
                modeList.map((m) => m.width + 'x' + m.height + '@' + m.frameRate).join(', '));
            let videoStream = null;
            let usedMode = null;
            for (const mode of modeList) {
                try {
                    videoStream = await window.navigator.mediaDevices.getUserMedia({
                        video: {
                            deviceId: { exact: videoDevice.deviceId },
                            width: { exact: mode.width },
                            height: { exact: mode.height },
                            frameRate: { exact: mode.frameRate }
                        }
                    });
                    usedMode = mode;
                    console.log('Video stream started: ' + mode.width + 'x' + mode.height + ' @ ' + mode.frameRate + 'fps');
                    break;
                } catch (e) {
                    console.log('Failed to start video stream with mode ' +
                        mode.width + 'x' + mode.height + '@' + mode.frameRate + 'fps:', e);
                }
            }
            if (!videoStream) {
                console.error('Failed to start video stream with all modes');
                alert(I18N.t('settings.display.startFailed'));
                return;
            }
            const wantedRes = findCaptureResolution(captureResolutionOverride);
            const wantedFps = captureFrameRateOverride !== FRAME_RATE_AUTO
                ? parseInt(captureFrameRateOverride, 10)
                : null;
            if (usedMode && (
                (wantedRes && (usedMode.width !== wantedRes.width || usedMode.height !== wantedRes.height)) ||
                (wantedFps != null && usedMode.frameRate !== wantedFps)
            )) {
                notify('<i class="yellow warning sign icon"></i> ' + I18N.t('video.modeFallback', {
                    mode: usedMode.width + '×' + usedMode.height + '@' + usedMode.frameRate
                }), { class: 'warning' });
            }
            const video = byId('uk-video');
            video.srcObject = videoStream;
            window.currentStream = videoStream;
            const videoTrack = videoStream.getVideoTracks()[0];
            const videoSettings = videoTrack.getSettings();
            console.log('Video stream settings: ' + videoSettings.width + 'x' + videoSettings.height +
                ' @ ' + videoSettings.frameRate + 'fps');
            if (audioDevice) {
                try {
                    const audioStream = await window.navigator.mediaDevices.getUserMedia({
                        audio: {
                            groupId: { exact: audioDevice.groupId },
                            sampleRate: 96000,
                            sampleSize: 16,
                            echoCancellation: false,
                            noiseSuppression: false,
                            autoGainControl: false
                        }
                    });
                    window.currentAudioStream = audioStream;
                    window.kvmAudioContext = new AudioContext({ sampleRate: 96000 });
                    const source = window.kvmAudioContext.createMediaStreamSource(audioStream);
                    window.kvmGainNode = window.kvmAudioContext.createGain();
                    const initialGain = (typeof extraGain === 'number' && !isNaN(extraGain)) ? extraGain : 1.0;
                    window.kvmGainNode.gain.value = initialGain;
                    await window.kvmAudioContext.audioWorklet.addModule(
                        'data:application/javascript;charset=utf8,' + encodeURIComponent(SPLIT_WORKLET_SOURCE));
                    const splitter = new AudioWorkletNode(window.kvmAudioContext, 'split-processor', {
                        numberOfInputs: 1,
                        numberOfOutputs: 1
                    });
                    source.connect(window.kvmGainNode);
                    window.kvmGainNode.connect(splitter);
                    splitter.connect(window.kvmAudioContext.destination);
                    if (typeof audioEnabled !== 'undefined' && !audioEnabled) {
                        window.kvmAudioContext.suspend();
                    }
                    console.log('Audio stream started successfully');
                } catch (e) {
                    console.error('Failed to start audio stream:', e);
                }
            }
            setTimeout(resizeTouchscreenToVideo, 500);
        } catch (e) {
            console.error('Unable to access media devices:', e);
            alert(I18N.t('media.noAccess', { error: e.message }));
        } finally {
            streamStartInProgress = false;
        }
    }
    function getResolutionFromCurrentStream() {
        if (!window.currentStream) return null;
        const track = window.currentStream.getVideoTracks()[0];
        const settings = track.getSettings();
        return { width: settings.width, height: settings.height };
    }
    function isWailsRuntime() {
        return !!(window.runtime && typeof window.runtime.WindowFullscreen === 'function');
    }
    function setFullscreenButtonIcon(fullscreen) {
        const icon = document.querySelector('#uk-fullscreen-btn i');
        if (icon) icon.className = fullscreen ? 'compress icon' : 'expand icon';
    }
    async function isAppFullscreen() {
        if (isWailsRuntime() && typeof window.runtime.WindowIsFullscreen === 'function') {
            try {
                return !!(await window.runtime.WindowIsFullscreen());
            } catch (_) {}
        }
        return !!(document.fullscreenElement || document.webkitFullscreenElement ||
            document.mozFullScreenElement || document.msFullscreenElement);
    }
    async function enterAppFullscreen() {
        if (isWailsRuntime()) {
            window.runtime.WindowFullscreen();
            setFullscreenButtonIcon(true);
            return;
        }
        const body = document.body;
        if (body.requestFullscreen) await body.requestFullscreen();
        else if (body.webkitRequestFullscreen) body.webkitRequestFullscreen();
        else if (body.mozRequestFullScreen) body.mozRequestFullScreen();
        else if (body.msRequestFullscreen) body.msRequestFullscreen();
        setFullscreenButtonIcon(true);
    }
    async function exitAppFullscreen() {
        if (isWailsRuntime()) {
            window.runtime.WindowUnfullscreen();
            setFullscreenButtonIcon(false);
            return;
        }
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        else if (document.mozCancelFullScreen) document.mozCancelFullScreen();
        else if (document.msExitFullscreen) document.msExitFullscreen();
        setFullscreenButtonIcon(false);
    }
    async function toggleAppFullscreen() {
        if (await isAppFullscreen()) await exitAppFullscreen();
        else await enterAppFullscreen();
    }
    function toggleFullScreen() {
        toggleAppFullscreen();
    }
    const SKIP_PROMPT_KEY = 'usb_kvm_skip_connect_prompt';
    function showKvmConnectPrompt() {
        const prompt = byId('uk-kvm-connect-prompt');
        if (!prompt) {
            startStream();
            return;
        }
        prompt.style.display = 'flex';
        requestAnimationFrame(() => prompt.classList.add('visible'));
    }
    function hideKvmConnectPrompt() {
        const prompt = byId('uk-kvm-connect-prompt');
        if (!prompt) return;
        prompt.classList.remove('visible');
        setTimeout(() => { prompt.style.display = 'none'; }, 260);
    }
    async function onCaptureModeChange() {
        if (captureModeUiSilent) return;
        const dropdown = byId('uk-capture-mode-dropdown');
        const next = dropdown ? dropdown.value : getCaptureModeValue();
        const current = getCaptureModeValue();
        if (String(next) === String(current)) return;
        applyCaptureModeValue(next);
        saveSettingsIfAvailable();
        notify('<i class="blue sync icon"></i> ' + I18N.t('settings.display.reapplying'));
        await startStream();
        if (typeof updateCapturePropertiesTable === 'function') updateCapturePropertiesTable();
    }
    (function initSignalMonitor() {
        const BAR_COLORS = [
            { r: 255, g: 255, b: 255 },
            { r: 255, g: 255, b: 0 },
            { r: 0, g: 234, b: 255 },
            { r: 0, g: 234, b: 0 },
            { r: 255, g: 32, b: 255 },
            { r: 255, g: 32, b: 0 },
            { r: 0, g: 24, b: 255 }
        ];
        const TOLERANCE = 45;
        const CHECK_MS = 1000;
        const BLACK_CUTOFF = 30;
        const video = byId('uk-video');
        const overlay = byId('uk-no-signal-overlay');
        if (!video || !overlay) return;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        function sameColor(a, b) {
            return Math.abs(a.r - b.r) <= TOLERANCE &&
                Math.abs(a.g - b.g) <= TOLERANCE &&
                Math.abs(a.b - b.b) <= TOLERANCE;
        }
        function rowContentBounds(row, width) {
            let left = 0;
            let right = width - 1;
            for (let x = 0; x < width; x++) {
                const i = x * 4;
                if (row[i] > BLACK_CUTOFF || row[i + 1] > BLACK_CUTOFF || row[i + 2] > BLACK_CUTOFF) {
                    left = x;
                    break;
                }
            }
            for (let x = width - 1; x >= left; x--) {
                const i = x * 4;
                if (row[i] > BLACK_CUTOFF || row[i + 1] > BLACK_CUTOFF || row[i + 2] > BLACK_CUTOFF) {
                    right = x;
                    break;
                }
            }
            return { left: left, right: right };
        }
        function showsColorBars() {
            if (!video.srcObject || !video.videoWidth || !video.videoHeight) return false;
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const stripes = BAR_COLORS.length;
            const probeRows = [
                Math.floor(canvas.height * 0.25),
                Math.floor(canvas.height * 0.5),
                Math.floor(canvas.height * 0.75)
            ];
            for (const y of probeRows) {
                const row = ctx.getImageData(0, y, canvas.width, 1).data;
                const bounds = rowContentBounds(row, canvas.width);
                const contentWidth = bounds.right - bounds.left + 1;
                if (contentWidth < canvas.width * 0.25) return false;
                const stripeWidth = contentWidth / stripes;
                for (let s = 0; s < stripes; s++) {
                    const sampleX = Math.floor(bounds.left + stripeWidth * s + stripeWidth / 2);
                    const i = sampleX * 4;
                    if (!sameColor({ r: row[i], g: row[i + 1], b: row[i + 2] }, BAR_COLORS[s])) {
                        return false;
                    }
                }
            }
            return true;
        }
        setInterval(() => {
            const bars = showsColorBars();
            videoCaptureOngoing = !bars;
            overlay.style.display = bars ? 'flex' : 'none';
        }, CHECK_MS);
    })();
    function setVideoPreviewStatus(key) {
        videoPreviewStatusKey = key || '';
        const status = byId('uk-video-device-preview-status');
        if (status) status.textContent = videoPreviewStatusKey ? I18N.t(videoPreviewStatusKey) : '';
    }
    function updateVideoDeviceActions() {
        const actions = byId('uk-video-device-actions');
        if (actions) {
            actions.style.display = pendingVideoDeviceId === videoDeviceOverride ? 'none' : '';
        }
    }
    async function refreshVideoDeviceSelector() {
        const dropdown = byId('uk-video-device-dropdown');
        if (!dropdown) return;
        let devices;
        try {
            devices = await window.navigator.mediaDevices.enumerateDevices();
        } catch (e) {
            console.error('Failed to enumerate video devices:', e);
            return;
        }
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        const detected = autoDetectCaptureDevices(devices);
        const autoLabel = detected.videoDevice
            ? I18N.t('settings.display.autoDetectWith', {
                name: detected.videoDevice.label || I18N.t('settings.display.deviceUnnamed')
            })
            : I18N.t('settings.display.autoDetectNone');
        dropdown.innerHTML = '';
        const autoOption = document.createElement('option');
        autoOption.value = RESOLUTION_AUTO;
        autoOption.textContent = autoLabel;
        dropdown.appendChild(autoOption);
        videoInputs.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.textContent = device.label || I18N.t('settings.display.deviceFallback', { index: index + 1 });
            dropdown.appendChild(option);
        });
        if (pendingVideoDeviceId !== RESOLUTION_AUTO &&
            !findDeviceById(devices, 'videoinput', pendingVideoDeviceId)) {
            pendingVideoDeviceId = videoDeviceOverride;
        }
        dropdown.value = pendingVideoDeviceId;
        if (!dropdown.value) {
            pendingVideoDeviceId = RESOLUTION_AUTO;
            dropdown.value = RESOLUTION_AUTO;
        }
        updateVideoDeviceActions();
    }
    async function resolveVideoDeviceId(selection) {
        if (selection !== RESOLUTION_AUTO) return selection;
        try {
            const devices = await window.navigator.mediaDevices.enumerateDevices();
            const detected = autoDetectCaptureDevices(devices);
            return detected.videoDevice ? detected.videoDevice.deviceId : null;
        } catch (_) {
            return null;
        }
    }
    async function startVideoDevicePreview(selection) {
        const preview = byId('uk-video-device-preview');
        if (!preview) return;
        stopVideoDevicePreview();
        const deviceId = await resolveVideoDeviceId(selection);
        if (!deviceId) {
            setVideoPreviewStatus('settings.display.preview.noDevice');
            return;
        }
        const liveTrack = window.currentStream ? window.currentStream.getVideoTracks()[0] : null;
        if (liveTrack && liveTrack.getSettings().deviceId === deviceId) {
            preview.srcObject = window.currentStream;
            setVideoPreviewStatus('settings.display.preview.inUse');
            return;
        }
        setVideoPreviewStatus('settings.display.preview.opening');
        try {
            videoDevicePreviewStream = await window.navigator.mediaDevices.getUserMedia({
                video: { deviceId: { exact: deviceId } }
            });
            preview.srcObject = videoDevicePreviewStream;
            setVideoPreviewStatus('settings.display.preview.hint');
        } catch (e) {
            console.error('Failed to preview video device:', e);
            setVideoPreviewStatus('settings.display.preview.failed');
        }
    }
    function stopVideoDevicePreview() {
        const preview = byId('uk-video-device-preview');
        if (preview) preview.srcObject = null;
        if (videoDevicePreviewStream) {
            for (const track of videoDevicePreviewStream.getTracks()) track.stop();
            videoDevicePreviewStream = null;
        }
        setVideoPreviewStatus('');
    }
    function onVideoDeviceSelectionChange() {
        const dropdown = byId('uk-video-device-dropdown');
        if (!dropdown) return;
        pendingVideoDeviceId = dropdown.value;
        updateVideoDeviceActions();
        startVideoDevicePreview(pendingVideoDeviceId);
    }
    async function confirmVideoDeviceSelection() {
        const confirmBtn = byId('uk-video-device-confirm-btn');
        if (confirmBtn) confirmBtn.classList.add('loading', 'disabled');
        stopVideoDevicePreview();
        setVideoDeviceOverride(pendingVideoDeviceId);
        saveSettingsIfAvailable();
        await startStream();
        if (confirmBtn) confirmBtn.classList.remove('loading', 'disabled');
        updateVideoDeviceActions();
        updateCapturePropertiesTable();
        startVideoDevicePreview(pendingVideoDeviceId);
        notify('<i class="check icon"></i> ' + I18N.t(videoDeviceOverride === RESOLUTION_AUTO
            ? 'settings.display.toast.revertedAuto'
            : 'settings.display.toast.deviceUpdated'));
    }
    function cancelVideoDeviceSelection() {
        pendingVideoDeviceId = videoDeviceOverride;
        const dropdown = byId('uk-video-device-dropdown');
        if (dropdown) dropdown.value = pendingVideoDeviceId;
        updateVideoDeviceActions();
        startVideoDevicePreview(pendingVideoDeviceId);
    }
    async function openVideoDeviceSelector() {
        pendingVideoDeviceId = videoDeviceOverride;
        await refreshVideoDeviceSelector();
        startVideoDevicePreview(pendingVideoDeviceId);
    }
    function closeVideoDeviceSelector() {
        stopVideoDevicePreview();
        pendingVideoDeviceId = videoDeviceOverride;
        const dropdown = byId('uk-video-device-dropdown');
        if (dropdown) dropdown.value = pendingVideoDeviceId;
        updateVideoDeviceActions();
    }
    function toggleSettingsOverlay() {
        const overlay = byId('uk-settings-overlay');
        if (!overlay) return;
        overlay.classList.toggle('visible');
        if (overlay.classList.contains('visible')) {
            updateCapturePropertiesTable();
            openVideoDeviceSelector();
        } else {
            closeVideoDeviceSelector();
        }
    }
    function closeSettingsOverlay() {
        const overlay = byId('uk-settings-overlay');
        if (!overlay) return;
        overlay.classList.remove('visible');
        closeVideoDeviceSelector();
    }
    function updateCapturePropertiesTable() {
        const tbody = byId('uk-capture-props-body');
        if (!tbody) return;
        tbody.innerHTML = '';
        const addRow = (label, value) => {
            const tr = document.createElement('tr');
            const cellLabel = document.createElement('td');
            cellLabel.textContent = label;
            cellLabel.style.fontWeight = '600';
            const cellValue = document.createElement('td');
            cellValue.textContent = value;
            tr.appendChild(cellLabel);
            tr.appendChild(cellValue);
            tbody.appendChild(tr);
        };
        const stream = window.currentStream;
        if (!stream || stream.getVideoTracks().length === 0) {
            addRow(I18N.t('settings.display.props.status'), I18N.t('settings.display.props.noVideo'));
            return;
        }
        const track = stream.getVideoTracks()[0];
        const settings = track.getSettings();
        const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
        const state = track.readyState === 'live'
            ? I18N.t('settings.display.props.live')
            : (track.readyState === 'ended' ? I18N.t('settings.display.props.ended') : track.readyState);
        addRow(I18N.t('settings.display.props.status'), state);
        addRow(I18N.t('settings.display.props.resolution'),
            (settings.width || '-') + ' × ' + (settings.height || '-'));
        addRow(I18N.t('settings.display.props.fps'), settings.frameRate ? settings.frameRate + ' fps' : '-');
        addRow(I18N.t('settings.display.props.device'), track.label || '-');
        if (settings.deviceId) addRow(I18N.t('settings.display.props.deviceId'), settings.deviceId.substring(0, 16) + '…');
        if (settings.groupId) addRow(I18N.t('settings.display.props.groupId'), settings.groupId.substring(0, 16) + '…');
        if (settings.aspectRatio) addRow(I18N.t('settings.display.props.aspectRatio'), settings.aspectRatio.toFixed(4));
        if (caps.width) addRow(I18N.t('settings.display.props.maxResolution'), caps.width.max + ' × ' + caps.height.max);
        if (caps.frameRate) addRow(I18N.t('settings.display.props.maxFps'), caps.frameRate.max + ' fps');
    }
    function setExtraGain(value) {
        let gain = parseFloat(value);
        if (isNaN(gain)) gain = 1.0;
        gain = Math.max(0, Math.min(3, gain));
        extraGain = gain;
        if (window.kvmGainNode && window.kvmAudioContext) {
            window.kvmGainNode.gain.setTargetAtTime(extraGain, window.kvmAudioContext.currentTime, 0.02);
        }
    }
    function toggleEnableAudio() {
        const chk = byId('uk-chk-settings-enable-audio');
        audioEnabled = chk ? chk.checked : true;
        if (!window.kvmAudioContext) return;
        if (audioEnabled) {
            window.kvmAudioContext.resume();
            notify('<i class="volume up icon"></i> ' + I18N.t('settings.audio.toast.on'));
        } else {
            window.kvmAudioContext.suspend();
            notify('<i class="volume off icon"></i> ' + I18N.t('settings.audio.toast.off'));
        }
    }
    function applyLocalCursorStyle() {
        document.documentElement.classList.toggle('cursor-circle', !!circleCursorEnabled);
        const layer = byId('uk-touchscreen');
        if (layer) {
            layer.classList.toggle('cursor-hidden', !showLocalCursor);
            layer.style.cursor = '';
        }
    }
    function toggleShowLocalCursor() {
        const chk = byId('uk-chk-settings-show-local-cursor');
        showLocalCursor = chk ? chk.checked : true;
        applyLocalCursorStyle();
        notify('<i class="mouse pointer icon"></i> ' + I18N.t(showLocalCursor
            ? 'settings.kbm.toast.cursorOn'
            : 'settings.kbm.toast.cursorOff'));
    }
    function toggleCircleCursor() {
        const chk = byId('uk-chk-settings-circle-cursor');
        circleCursorEnabled = chk ? chk.checked : true;
        applyLocalCursorStyle();
        notify(circleCursorEnabled
            ? '<i class="circle outline icon"></i> ' + I18N.t('settings.kbm.toast.circleOn')
            : '<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.circleOff'));
    }
    function syncWailsTitleBarTheme() {
        try {
            if (window.runtime && typeof window.runtime.WindowSetDarkTheme === 'function') {
                window.runtime.WindowSetDarkTheme();
            }
            if (window.go && window.go.main && window.go.main.App &&
                typeof window.go.main.App.SetTitleBarDark === 'function') {
                window.go.main.App.SetTitleBarDark();
            }
        } catch (e) {
            console.warn('syncWailsTitleBarTheme failed:', e);
        }
    }
    function toggleInvertScrollwheel() {
        const chk = byId('uk-chk-settings-invert-scrollwheel');
        invertScrollEnabled = chk ? chk.checked : false;
        notify('<i class="exchange icon"></i> ' + I18N.t(invertScrollEnabled
            ? 'settings.kbm.toast.invertOn'
            : 'settings.kbm.toast.invertOff'));
    }
    function toggleRelativeMouseMode() {
        const chk = byId('uk-chk-settings-relative-mouse-mode');
        relativeMouseEnabled = chk ? chk.checked : false;
        controller.Config.AbsoluteMode = !relativeMouseEnabled;
        if (relativeMouseEnabled) {
            touchLayer.requestPointerLock();
            notify('<i class="arrows alternate icon"></i> ' + I18N.t('settings.kbm.toast.relativeOn'));
            closeSettingsOverlay();
        } else {
            if (document.pointerLockElement === touchLayer) document.exitPointerLock();
            notify('<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.absoluteOn'));
        }
    }
    function toggleCtrlCmdSwap() {
        ctrlCmdSwapEnabled = !ctrlCmdSwapEnabled;
        const btn = byId('uk-btn-ctrl-cmd-swap');
        if (btn) {
            btn.classList.toggle('green', ctrlCmdSwapEnabled);
            btn.classList.toggle('grey', !ctrlCmdSwapEnabled);
        }
        notify('<i class="exchange icon"></i> ' + I18N.t(ctrlCmdSwapEnabled
            ? 'settings.kbm.toast.ctrlCmdOn'
            : 'settings.kbm.toast.ctrlCmdOff'));
        saveSettingsIfAvailable();
    }
    function toggleAskOnPaste() {
        const chk = byId('uk-chk-settings-ask-on-paste');
        askOnPasteEnabled = chk ? chk.checked : false;
        notify('<i class="clipboard icon"></i> ' + I18N.t(askOnPasteEnabled
            ? 'settings.kbm.toast.askPasteOn'
            : 'settings.kbm.toast.askPasteOff'));
    }
    function toggleMouseJiggler() {
        const chk = byId('uk-chk-settings-mouse-jiggler');
        const enabled = chk ? chk.checked : false;
        if (typeof window.setMouseJigglerEnabled === 'function') window.setMouseJigglerEnabled(enabled);
        notify('<i class="mouse pointer icon"></i> ' + I18N.t(enabled
            ? 'settings.kbm.toast.jigglerOn'
            : 'settings.kbm.toast.jigglerOff'));
    }
    (function initMouseJiggler() {
        const IDLE_MS = 30000;
        const PERIOD_MS = 5000;
        const STEP = 10;
        let enabled = false;
        let idleTimer = null;
        let tickTimer = null;
        let direction = 1;
        function stopTicks() {
            if (tickTimer) {
                clearInterval(tickTimer);
                tickTimer = null;
            }
        }
        async function nudge() {
            if (!serialPort || !serialPort.readable || !serialPort.writable) return;
            try {
                let dx = STEP * direction;
                if (dx < 0) dx = 256 + dx;
                await controller.MouseMoveRelative(dx, 0, 0);
                direction = -direction;
            } catch (_) {
            }
        }
        function armIdle() {
            stopTicks();
            if (idleTimer) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
            if (!enabled) return;
            idleTimer = setTimeout(() => {
                direction = 1;
                nudge();
                tickTimer = setInterval(nudge, PERIOD_MS);
            }, IDLE_MS);
        }
        window.setMouseJigglerEnabled = function (on) {
            enabled = !!on;
            if (enabled) {
                armIdle();
            } else {
                stopTicks();
                if (idleTimer) {
                    clearTimeout(idleTimer);
                    idleTimer = null;
                }
            }
        };
        for (const type of ['mousemove', 'mousedown', 'mouseup', 'wheel', 'touchstart', 'touchmove']) {
            touchLayer.addEventListener(type, () => {
                if (enabled) armIdle();
            });
        }
        window.addEventListener('keydown', () => { if (enabled) armIdle(); });
        window.addEventListener('keyup', () => { if (enabled) armIdle(); });
    })();
    let sharpenRaf = null;
    function _getSharpenCanvasRect(video) {
        const rect = video.getBoundingClientRect();
        const resolution = getResolutionFromCurrentStream();
        let aspect = 16 / 9;
        if (resolution && resolution.width && resolution.height) {
            aspect = resolution.width / resolution.height;
        }
        if (rect.width / rect.height > aspect) {
            const height = rect.height;
            const width = rect.height * aspect;
            return { left: rect.left + (rect.width - width) / 2, top: rect.top, width: width, height: height };
        }
        const width = rect.width;
        const height = rect.width / aspect;
        return { left: rect.left, top: rect.top + (rect.height - height) / 2, width: width, height: height };
    }
    function initWebGLSharpener(video, canvas, gl) {
        const VERT = [
            'attribute vec2 aPos;',
            'varying vec2 vUv;',
            'void main() {',
            '    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);',
            '    gl_Position = vec4(aPos, 0.0, 1.0);',
            '}'
        ].join('\n');
        const FRAG = [
            'precision mediump float;',
            'uniform sampler2D uFrame;',
            'uniform vec2 uStep;',
            'uniform float uAmount;',
            'varying vec2 vUv;',
            'void main() {',
            '    vec3 c = texture2D(uFrame, vUv).rgb;',
            '    vec3 sum = c * 4.0;',
            '    sum += 2.0 * texture2D(uFrame, vUv + vec2(-uStep.x, 0.0)).rgb;',
            '    sum += 2.0 * texture2D(uFrame, vUv + vec2( uStep.x, 0.0)).rgb;',
            '    sum += 2.0 * texture2D(uFrame, vUv + vec2(0.0, -uStep.y)).rgb;',
            '    sum += 2.0 * texture2D(uFrame, vUv + vec2(0.0,  uStep.y)).rgb;',
            '    sum += texture2D(uFrame, vUv + vec2(-uStep.x, -uStep.y)).rgb;',
            '    sum += texture2D(uFrame, vUv + vec2( uStep.x, -uStep.y)).rgb;',
            '    sum += texture2D(uFrame, vUv + vec2(-uStep.x,  uStep.y)).rgb;',
            '    sum += texture2D(uFrame, vUv + vec2( uStep.x,  uStep.y)).rgb;',
            '    vec3 blur = sum / 16.0;',
            '    gl_FragColor = vec4(clamp(c + uAmount * (c - blur), 0.0, 1.0), 1.0);',
            '}'
        ].join('\n');
        function compile(type, source) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                console.error('[Sharpen] shader compile:', gl.getShaderInfoLog(shader));
                return null;
            }
            return shader;
        }
        const vertShader = compile(gl.VERTEX_SHADER, VERT);
        const fragShader = compile(gl.FRAGMENT_SHADER, FRAG);
        if (!vertShader || !fragShader) return;
        const program = gl.createProgram();
        gl.attachShader(program, vertShader);
        gl.attachShader(program, fragShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('[Sharpen] shader link:', gl.getProgramInfoLog(program));
            return;
        }
        const quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        const aPos = gl.getAttribLocation(program, 'aPos');
        const uFrame = gl.getUniformLocation(program, 'uFrame');
        const uStep = gl.getUniformLocation(program, 'uStep');
        const uAmount = gl.getUniformLocation(program, 'uAmount');
        function positionCanvas() {
            const r = _getSharpenCanvasRect(video);
            canvas.style.left = r.left + 'px';
            canvas.style.top = r.top + 'px';
            canvas.style.width = r.width + 'px';
            canvas.style.height = r.height + 'px';
        }
        function frame() {
            if (!imageSharpeningEnabled) return;
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            if (!vw || !vh) {
                sharpenRaf = requestAnimationFrame(frame);
                return;
            }
            if (canvas.width !== vw || canvas.height !== vh) {
                canvas.width = vw;
                canvas.height = vh;
                gl.viewport(0, 0, vw, vh);
            }
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
            gl.useProgram(program);
            gl.uniform1i(uFrame, 0);
            gl.uniform2f(uStep, 1.0 / vw, 1.0 / vh);
            gl.uniform1f(uAmount, 1.0);
            gl.bindBuffer(gl.ARRAY_BUFFER, quad);
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            positionCanvas();
            sharpenRaf = requestAnimationFrame(frame);
        }
        window.startSharpeningPipeline = function () {
            positionCanvas();
            canvas.style.display = 'block';
            if (sharpenRaf) cancelAnimationFrame(sharpenRaf);
            sharpenRaf = requestAnimationFrame(frame);
        };
        window.stopSharpeningPipeline = function () {
            if (sharpenRaf) {
                cancelAnimationFrame(sharpenRaf);
                sharpenRaf = null;
            }
            canvas.style.display = 'none';
        };
        window.addEventListener('resize', () => {
            if (imageSharpeningEnabled) positionCanvas();
        });
    }
    function initCanvasSharpener(video, canvas) {
        const srcCanvas = document.createElement('canvas');
        const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
        const outCtx = canvas.getContext('2d');
        let horizontal = null;
        let blurred = null;
        function ensureScratch(size) {
            if (!horizontal || horizontal.length !== size) {
                horizontal = new Uint8ClampedArray(size);
                blurred = new Uint8ClampedArray(size);
            }
        }
        function unsharp(data, w, h, amount) {
            const size = w * h * 4;
            ensureScratch(size);
            for (let y = 0; y < h; y++) {
                const row = y * w;
                for (let x = 0; x < w; x++) {
                    const i = (row + x) * 4;
                    const il = x > 0 ? i - 4 : i;
                    const ir = x < w - 1 ? i + 4 : i;
                    horizontal[i] = (data[il] + (data[i] << 1) + data[ir]) >> 2;
                    horizontal[i + 1] = (data[il + 1] + (data[i + 1] << 1) + data[ir + 1]) >> 2;
                    horizontal[i + 2] = (data[il + 2] + (data[i + 2] << 1) + data[ir + 2]) >> 2;
                    horizontal[i + 3] = 255;
                }
            }
            for (let y = 0; y < h; y++) {
                const row = y * w;
                const above = (y > 0 ? y - 1 : 0) * w;
                const below = (y < h - 1 ? y + 1 : h - 1) * w;
                for (let x = 0; x < w; x++) {
                    const i = (row + x) * 4;
                    const it = (above + x) * 4;
                    const ib = (below + x) * 4;
                    blurred[i] = (horizontal[it] + (horizontal[i] << 1) + horizontal[ib]) >> 2;
                    blurred[i + 1] = (horizontal[it + 1] + (horizontal[i + 1] << 1) + horizontal[ib + 1]) >> 2;
                    blurred[i + 2] = (horizontal[it + 2] + (horizontal[i + 2] << 1) + horizontal[ib + 2]) >> 2;
                    blurred[i + 3] = 255;
                }
            }
            for (let i = 0; i < size; i += 4) {
                data[i] = Math.max(0, Math.min(255, data[i] + amount * (data[i] - blurred[i])));
                data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + amount * (data[i + 1] - blurred[i + 1])));
                data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + amount * (data[i + 2] - blurred[i + 2])));
            }
        }
        function positionCanvas() {
            const r = _getSharpenCanvasRect(video);
            canvas.style.left = r.left + 'px';
            canvas.style.top = r.top + 'px';
            canvas.style.width = r.width + 'px';
            canvas.style.height = r.height + 'px';
        }
        function frame() {
            if (!imageSharpeningEnabled) return;
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            if (!vw || !vh) {
                sharpenRaf = requestAnimationFrame(frame);
                return;
            }
            if (srcCanvas.width !== vw || srcCanvas.height !== vh) {
                srcCanvas.width = vw;
                srcCanvas.height = vh;
                canvas.width = vw;
                canvas.height = vh;
            }
            srcCtx.drawImage(video, 0, 0, vw, vh);
            const image = srcCtx.getImageData(0, 0, vw, vh);
            unsharp(image.data, vw, vh, 1.0);
            outCtx.putImageData(image, 0, 0);
            positionCanvas();
            sharpenRaf = requestAnimationFrame(frame);
        }
        window.startSharpeningPipeline = function () {
            positionCanvas();
            canvas.style.display = 'block';
            if (sharpenRaf) cancelAnimationFrame(sharpenRaf);
            sharpenRaf = requestAnimationFrame(frame);
        };
        window.stopSharpeningPipeline = function () {
            if (sharpenRaf) {
                cancelAnimationFrame(sharpenRaf);
                sharpenRaf = null;
            }
            canvas.style.display = 'none';
        };
        window.addEventListener('resize', () => {
            if (imageSharpeningEnabled) positionCanvas();
        });
    }
    function initSharpeningPipeline() {
        const video = byId('uk-video');
        if (!video) return;
        const canvas = document.createElement('canvas');
        canvas.id = 'uk-sharpen-canvas';
        canvas.style.cssText = 'display:none;position:absolute;pointer-events:none;z-index:1;';
        video.insertAdjacentElement('afterend', canvas);
        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        if (gl) initWebGLSharpener(video, canvas, gl);
        else initCanvasSharpener(video, canvas);
    }
    function toggleImageSharpening() {
        const chk = byId('uk-chk-settings-image-sharpening');
        imageSharpeningEnabled = chk ? chk.checked : false;
        if (imageSharpeningEnabled) {
            if (typeof kvmTermEnabled !== 'undefined' && kvmTermEnabled) {
                if (typeof window.setKvmTermEnabled === 'function') window.setKvmTermEnabled(false, true);
                notify('<i class="terminal icon"></i> Terminal mode disabled (not compatible with image sharpening)');
            }
            if (typeof window.startSharpeningPipeline === 'function') window.startSharpeningPipeline();
            notify('<i class="magic icon"></i> ' + I18N.t('settings.display.toast.sharpeningOn'));
        } else {
            if (typeof window.stopSharpeningPipeline === 'function') window.stopSharpeningPipeline();
            notify('<i class="magic icon"></i> ' + I18N.t('settings.display.toast.sharpeningOff'));
        }
    }
    function setupBaudrateChangeHandler() {
        document.querySelectorAll('input[name="baudrate"]').forEach((radio) => {
            radio.addEventListener('change', async () => {
                if (!serialPort) return;
                const rate = parseInt(radio.value);
                const lastPath = (serialPort && serialPort._go && serialPort.path)
                    ? serialPort.path
                    : getSavedSerialPortPath();
                try {
                    notify('<i class="blue sync icon"></i> ' + I18N.t('serial.reconnecting', { baudrate: rate }));
                    await disconnectSerialPort({ clearSaved: false });
                    await sleep(100);
                    let ok = false;
                    if (hasGoSerialBackend() && lastPath && lastPath !== 'web-serial') {
                        ok = await openSerialPortHandle({ _go: true, path: lastPath, name: lastPath });
                    } else {
                        ok = await tryAutoConnectLastSerialPort();
                        if (!ok) await requestSerialPort();
                    }
                    notify(ok
                        ? '<i class="green check circle icon"></i> ' + I18N.t('serial.reconnectOk', { baudrate: rate })
                        : '<i class="exclamation icon"></i> ' + I18N.t('serial.reconnectFailed'),
                        ok ? undefined : { class: 'error' });
                } catch (e) {
                    console.error('Failed to reconnect with new baudrate:', e);
                    notify('<i class="exclamation icon"></i> ' + I18N.t('serial.reconnectFailedReload'), { class: 'error' });
                }
            });
        });
    }
    async function resetRemoteHID() {
        try {
            await controller.softReset();
            notify('<i class="green check circle icon"></i> ' + I18N.t('hid.softResetOk'));
            await sleep(50);
            await controller.SetModifierKey(16, false);
            await sleep(50);
            await controller.UnsetModifierKey(16, false);
            await sleep(100);
            await controller.SetModifierKey(17, false);
            await sleep(50);
            await controller.UnsetModifierKey(17, false);
            await sleep(100);
            await controller.SetModifierKey(18, false);
            await sleep(50);
            await controller.UnsetModifierKey(18, false);
        } catch (e) {
            notify('<i class="red exclamation icon"></i> ' + I18N.t('hid.resetFailed', { error: e.message }),
                { class: 'error' });
        }
    }
    async function sendKeyPress(keycode, needsShift) {
        if (!controller) return;
        if (needsShift) await controller.SetModifierKey(16, false);
        try {
            await controller.SendKeyboardPress(keycode);
            await controller.SendKeyboardRelease(keycode);
        } finally {
            if (needsShift) await controller.UnsetModifierKey(16, false);
        }
    }
    function cancelPasteText() {
        try {
            pasteCancelled = true;
        } catch (_) {
            window.pasteCancelled = true;
        }
        notify('<i class="orange exclamation icon"></i> ' + I18N.t('paste.cancelled'));
    }
    function bindStaticControls() {
        const selectBtn = byId('uk-select-serial-port');
        if (selectBtn) {
            selectBtn.addEventListener('click', () => {
                if (serialPort) {
                    disconnectSerialPort();
                    selectBtn.classList.remove('negative');
                    const icon = selectBtn.querySelector('i');
                    if (icon) icon.className = 'keyboard icon';
                } else {
                    requestSerialPort();
                }
            });
        }
        const fullscreenBtn = byId('uk-fullscreen-btn');
        if (fullscreenBtn) fullscreenBtn.addEventListener('click', () => toggleAppFullscreen());
        const refreshBtn = byId('uk-refresh-btn');
        if (refreshBtn) refreshBtn.addEventListener('click', () => window.location.reload());
        const connectBtn = byId('uk-kvm-connect-btn');
        if (connectBtn) {
            connectBtn.addEventListener('click', () => {
                const skipBox = byId('uk-chk-skip-connect-prompt');
                if (skipBox && skipBox.checked) {
                    try { localStorage.setItem(SKIP_PROMPT_KEY, 'true'); } catch (_) {}
                }
                hideKvmConnectPrompt();
                startStream();
            });
        }
        document.addEventListener('click', (e) => {
            const el = byId('uk-settings-overlay');
            if (el && el.classList.contains('visible') && e.target === el) closeSettingsOverlay();
        });
    }
    function bindTranslationRefresh() {
        document.addEventListener('i18n:change', () => {
            try { updateSelectedPortDisplay(serialPort); } catch (_) {}
            try { renderStackedKeys(); } catch (_) {}
            try { setVideoPreviewStatus(videoPreviewStatusKey); } catch (_) {}
            try { if (typeof refreshVideoDeviceSelector === 'function') refreshVideoDeviceSelector(); } catch (_) {}
            try { if (typeof updateCapturePropertiesTable === 'function') updateCapturePropertiesTable(); } catch (_) {}
            try { if (typeof populateCaptureModeDropdown === 'function') populateCaptureModeDropdown(); } catch (_) {}
        });
    }
    function bindDeviceWatcher() {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.addEventListener !== 'function') return;
        navigator.mediaDevices.addEventListener('devicechange', async () => {
            await startStream();
            const overlay = byId('uk-settings-overlay');
            if (overlay && overlay.classList.contains('visible')) {
                await refreshVideoDeviceSelector();
                startVideoDevicePreview(pendingVideoDeviceId);
            }
        });
    }
    function bootCapture() {
        loadVideoDeviceOverrideFromStorage();
        loadCaptureModeFromStorage();
        let skipPrompt = false;
        try { skipPrompt = localStorage.getItem(SKIP_PROMPT_KEY) === 'true'; } catch (_) {}
        if (skipPrompt) startStream();
        else showKvmConnectPrompt();
    }
    Object.assign(window, {
        isUsbKvmSerialPort: isUsbKvmSerialPort,
        getSavedSerialPortPath: getSavedSerialPortPath,
        saveLastSerialPortPath: saveLastSerialPortPath,
        clearLastSerialPortPath: clearLastSerialPortPath,
        getSelectedBaudrate: getSelectedBaudrate,
        updateSelectedPortDisplay: updateSelectedPortDisplay,
        updateRtsButton: updateRtsButton,
        toggleRts: toggleRts,
        hideSerialChooseModal: hideSerialChooseModal,
        refreshSerialChooseList: refreshSerialChooseList,
        showSerialChooseModal: showSerialChooseModal,
        openGoSerialPort: openGoSerialPort,
        openSerialPortHandle: openSerialPortHandle,
        requestSerialPortNative: requestSerialPortNative,
        requestSerialPort: requestSerialPort,
        disconnectSerialPort: disconnectSerialPort,
        tryAutoConnectLastSerialPort: tryAutoConnectLastSerialPort,
        setupBaudrateChangeHandler: setupBaudrateChangeHandler,
        resetRemoteHID: resetRemoteHID,
        sendKeyPress: sendKeyPress,
        cancelPasteText: cancelPasteText,
        HIDController: HIDController,
        controller: controller,
        resizeTouchscreenToVideo: resizeTouchscreenToVideo,
        swapCtrlCmd: swapCtrlCmd,
        isTypingInInput: isTypingInInput,
        isModifierKeyEvent: isModifierKeyEvent,
        modifierKeyCodeFromEvent: modifierKeyCodeFromEvent,
        flushMouseMoves: flushMouseMoves,
        setStackKeysEnabled: setStackKeysEnabled,
        setStackKeyToggle: setStackKeyToggle,
        setStackKeyLongPress: setStackKeyLongPress,
        isModifierKeyName: isModifierKeyName,
        formatStackKeyLabel: formatStackKeyLabel,
        escapeHtml: escapeHtml,
        renderStackedKeys: renderStackedKeys,
        showStackTrigger: showStackTrigger,
        hideStackTrigger: hideStackTrigger,
        enterStackMode: enterStackMode,
        exitStackMode: exitStackMode,
        addStackedKey: addStackedKey,
        undoStackedKey: undoStackedKey,
        sendStackedKeys: sendStackedKeys,
        forwardToggleKeyTap: forwardToggleKeyTap,
        handleStackKeydown: handleStackKeydown,
        handleStackKeyup: handleStackKeyup,
        setCaptureResolutionOverride: setCaptureResolutionOverride,
        getCaptureResolutionOverride: getCaptureResolutionOverride,
        setCaptureFrameRateOverride: setCaptureFrameRateOverride,
        getCaptureFrameRateOverride: getCaptureFrameRateOverride,
        findCaptureResolution: findCaptureResolution,
        parseCaptureModeValue: parseCaptureModeValue,
        formatCaptureModeValue: formatCaptureModeValue,
        getCaptureModeValue: getCaptureModeValue,
        applyCaptureModeValue: applyCaptureModeValue,
        populateCaptureModeDropdown: populateCaptureModeDropdown,
        syncCaptureModeDropdownUi: syncCaptureModeDropdownUi,
        loadCaptureModeFromStorage: loadCaptureModeFromStorage,
        isCaptureResolutionSet: isCaptureResolutionSet,
        buildCaptureModeList: buildCaptureModeList,
        requestMediaDevicePermission: requestMediaDevicePermission,
        isLinuxChromium: isLinuxChromium,
        findDevice: findDevice,
        autoDetectCaptureDevices: autoDetectCaptureDevices,
        setVideoDeviceOverride: setVideoDeviceOverride,
        getVideoDeviceOverride: getVideoDeviceOverride,
        loadVideoDeviceOverrideFromStorage: loadVideoDeviceOverrideFromStorage,
        findDeviceById: findDeviceById,
        stopCurrentStream: stopCurrentStream,
        startStream: startStream,
        getResolutionFromCurrentStream: getResolutionFromCurrentStream,
        onCaptureModeChange: onCaptureModeChange,
        isWailsRuntime: isWailsRuntime,
        setFullscreenButtonIcon: setFullscreenButtonIcon,
        isAppFullscreen: isAppFullscreen,
        enterAppFullscreen: enterAppFullscreen,
        exitAppFullscreen: exitAppFullscreen,
        toggleAppFullscreen: toggleAppFullscreen,
        toggleFullScreen: toggleFullScreen,
        showKvmConnectPrompt: showKvmConnectPrompt,
        hideKvmConnectPrompt: hideKvmConnectPrompt,
        toggleSettingsOverlay: toggleSettingsOverlay,
        closeSettingsOverlay: closeSettingsOverlay,
        updateCapturePropertiesTable: updateCapturePropertiesTable,
        setVideoPreviewStatus: setVideoPreviewStatus,
        updateVideoDeviceActions: updateVideoDeviceActions,
        refreshVideoDeviceSelector: refreshVideoDeviceSelector,
        resolveVideoDeviceId: resolveVideoDeviceId,
        startVideoDevicePreview: startVideoDevicePreview,
        stopVideoDevicePreview: stopVideoDevicePreview,
        onVideoDeviceSelectionChange: onVideoDeviceSelectionChange,
        confirmVideoDeviceSelection: confirmVideoDeviceSelection,
        cancelVideoDeviceSelection: cancelVideoDeviceSelection,
        openVideoDeviceSelector: openVideoDeviceSelector,
        closeVideoDeviceSelector: closeVideoDeviceSelector,
        setExtraGain: setExtraGain,
        toggleEnableAudio: toggleEnableAudio,
        applyLocalCursorStyle: applyLocalCursorStyle,
        toggleShowLocalCursor: toggleShowLocalCursor,
        toggleCircleCursor: toggleCircleCursor,
        syncWailsTitleBarTheme: syncWailsTitleBarTheme,
        toggleInvertScrollwheel: toggleInvertScrollwheel,
        toggleRelativeMouseMode: toggleRelativeMouseMode,
        toggleCtrlCmdSwap: toggleCtrlCmdSwap,
        toggleAskOnPaste: toggleAskOnPaste,
        toggleMouseJiggler: toggleMouseJiggler,
        _getSharpenCanvasRect: _getSharpenCanvasRect,
        toggleImageSharpening: toggleImageSharpening
    });
    syncWailsTitleBarTheme();
    setTimeout(syncWailsTitleBarTheme, 300);
    applyLocalCursorStyle();
    setupSerialChooseModal();
    bindGoSerialEvents();
    setTimeout(() => { tryAutoConnectLastSerialPort(); }, 400);
    setTimeout(() => { tryAutoConnectLastSerialPort(); }, 1200);
    bindPointerEvents();
    bindKeyboardEvents();
    bindStaticControls();
    bindTranslationRefresh();
    bindDeviceWatcher();
    resizeTouchscreenToVideo();
    window.addEventListener('resize', resizeTouchscreenToVideo);
    window.addEventListener('DOMContentLoaded', resizeTouchscreenToVideo);
    setTimeout(resizeTouchscreenToVideo, 1000);
    initSharpeningPipeline();
    bootCapture();
})();
