/*
    DezKVM-Go - Offline USB KVM Client

    Author: tobychui

    Note: This require HTTPS and user interaction to request serial port access.

    This file is part of DezKVM-Go.
    DezKVM-Go is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/*
    USB Serial Communication
*/
let serialPort = null;
let serialReader = null;
let serialWriter = null;
let serialReadBuffer = [];
let selectingSerialPort = false;
let productId = "Generic"; //Generation of DezKVM GO
let rtsAsserted = false; // Web Serial requestToSend state
let goSerialEventsBound = false;

// DezKVM HID serial only (decimal VID/PID as reported by Web Serial / Chromium)
const DEZKVM_SERIAL_FILTERS = [{ usbVendorId: 6790, usbProductId: 29987 }];
const LAST_SERIAL_PORT_KEY = 'dezkvm_last_serial_port';

function isDezKVMSerialPort(port) {
    if (port && port._go) return true; // Go backend already filters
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
        const raw = localStorage.getItem(LAST_SERIAL_PORT_KEY);
        if (!raw) return '';
        // Support plain "COM7" or JSON { path: "COM7" }
        if (raw.charAt(0) === '{') {
            const obj = JSON.parse(raw);
            return (obj && obj.path) ? String(obj.path) : '';
        }
        return String(raw);
    } catch (_) {
        return '';
    }
}

function saveLastSerialPortPath(path) {
    if (!path) return;
    try {
        localStorage.setItem(LAST_SERIAL_PORT_KEY, JSON.stringify({ path: String(path) }));
    } catch (_) {}
}

function clearLastSerialPortPath() {
    try {
        localStorage.removeItem(LAST_SERIAL_PORT_KEY);
    } catch (_) {}
}

function isGoSerialBackend() {
    return !!(window.go && window.go.main && window.go.main.App && typeof window.go.main.App.ListSerialPorts === 'function');
}

function decodeGoSerialPayload(payload) {
    if (!payload) return null;
    if (payload instanceof Uint8Array) return payload;
    if (Array.isArray(payload)) return new Uint8Array(payload);
    if (typeof payload === 'string') {
        try {
            const bin = atob(payload);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        } catch (_) {
            return null;
        }
    }
    return null;
}

function setupGoSerialEvents() {
    if (goSerialEventsBound || !isGoSerialBackend() || !window.runtime || typeof window.runtime.EventsOn !== 'function') {
        return;
    }
    goSerialEventsBound = true;
    window.runtime.EventsOn('serial:data', (payload) => {
        const bytes = decodeGoSerialPayload(payload);
        if (bytes && bytes.length) {
            serialReadBuffer.push(...bytes);
        }
    });
}

// Get selected baudrate from radio buttons
function getSelectedBaudrate() {
    const baudrateRadio = document.querySelector('input[name="baudrate"]:checked');
    return baudrateRadio ? parseInt(baudrateRadio.value) : 115200;
}
// Need a user triggered event to request serial port
document.getElementById('touchscreen').addEventListener('click', function(event) {
    //console.log('Video clicked at', event.clientX, event.clientY);
    if (!serialPort && !selectingSerialPort) {
        selectingSerialPort = true;
        requestSerialPort();
    }
});

// Update selected port display
const i18nText = (key, fallback) => (window.I18N ? I18N.t(key) : fallback);

function updateSelectedPortDisplay(port) {
    const selectedPortElem = document.getElementById('selectedPort');
    if (!selectedPortElem) return;
    if (port && port._go) {
        selectedPortElem.textContent = port.path || i18nText('menu.connected', '已连接');
    } else if (port && port.getInfo) {
        const info = port.getInfo();
        selectedPortElem.textContent = `VID: ${info.usbVendorId || '-'}, PID: ${info.usbProductId || '-'}`;
    } else if (port) {
        selectedPortElem.textContent = i18nText('menu.connected', '已连接');
    } else {
        selectedPortElem.textContent = i18nText('menu.disconnected', '未连接');
    }
}

// 切换语言后刷新顶栏的串口状态文案
document.addEventListener('i18n:change', function () {
    try { updateSelectedPortDisplay(serialPort); } catch (e) { /* 尚未初始化 */ }
    try { renderStackedKeys(); } catch (e) { /* 尚未初始化 */ }
});

// Sync RTS / USB-route button with current requestToSend state
// RTS low  → USB→LOCAL (default); RTS high → USB→TARGET
function updateRtsButton() {
    const btn = document.getElementById('btnToggleRts');
    if (!btn) return;
    if (!serialPort) {
        rtsAsserted = false;
        btn.classList.add('disabled', 'blue');
        btn.classList.remove('blue');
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

// Toggle Web Serial RTS (requestToSend) → USB LOCAL/TARGET
async function toggleRts() {
    if (!serialPort) {
        $('body').toast({ message: '<i class="warning icon"></i> ' + I18N.t('serial.notConnected') });
        return;
    }
    try {
        const next = !rtsAsserted;
        if (serialPort && serialPort._go) {
            await window.go.main.App.SerialSetRTS(next);
        } else {
            await serialPort.setSignals({ requestToSend: next });
        }
        rtsAsserted = next;
        updateRtsButton();
        $('body').toast({
            message: rtsAsserted
                ? '<i class="plug icon"></i> USB→TARGET'
                : '<i class="plug icon"></i> USB→LOCAL'
        });
    } catch (e) {
        console.error('Failed to set RTS:', e);
        $('body').toast({ message: '<i class="warning icon"></i> ' + I18N.t('serial.rtsFailed') });
    }
}

function serialPortLabel(port) {
    if (port && port._go) {
        return {
            title: port.path || port.name || I18N.t('serial.portFallback'),
            meta: port.name && port.name !== port.path ? port.name : I18N.t('serial.systemMeta')
        };
    }
    try {
        const info = port && port.getInfo ? port.getInfo() : {};
        const vid = info.usbVendorId != null ? ('0x' + Number(info.usbVendorId).toString(16).toUpperCase()) : null;
        const pid = info.usbProductId != null ? ('0x' + Number(info.usbProductId).toString(16).toUpperCase()) : null;
        if (vid || pid) {
            return {
                title: I18N.t('serial.deviceTitle'),
                meta: [vid ? ('VID ' + vid) : null, pid ? ('PID ' + pid) : null].filter(Boolean).join(' · ')
            };
        }
    } catch (_) {}
    return { title: I18N.t('serial.authorizedTitle'), meta: I18N.t('serial.clickToConnect') };
}

function hideSerialChooseModal() {
    const modal = document.getElementById('serialChooseModal');
    if (!modal) return;
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
}

async function refreshSerialChooseList() {
    const list = document.getElementById('serialChooseList');
    const empty = document.getElementById('serialChooseEmpty');
    if (!list) return [];

    list.innerHTML = '';
    let ports = [];
    try {
        if (isGoSerialBackend()) {
            const listed = await window.go.main.App.ListSerialPorts();
            ports = (listed || []).map((p) => ({
                _go: true,
                path: p.path || p.Path || '',
                name: p.name || p.Name || p.path || p.Path || '',
            }));
        } else if (navigator.serial && navigator.serial.getPorts) {
            ports = (await navigator.serial.getPorts()).filter(isDezKVMSerialPort);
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
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'serial-choose-item';
        btn.innerHTML =
            '<span class="serial-choose-item-icon"><i class="usb icon"></i></span>' +
            '<span class="serial-choose-item-body">' +
                '<div class="serial-choose-item-title"></div>' +
                '<div class="serial-choose-item-meta"></div>' +
            '</span>';
        btn.querySelector('.serial-choose-item-title').textContent = label.title + (ports.length > 1 ? (' #' + (index + 1)) : '');
        btn.querySelector('.serial-choose-item-meta').textContent = label.meta;
        btn.addEventListener('click', async () => {
            hideSerialChooseModal();
            await openSerialPortHandle(port);
        });
        list.appendChild(btn);
    });
    return ports;
}

async function showSerialChooseModal() {
    const modal = document.getElementById('serialChooseModal');
    if (!modal) {
        return requestSerialPortNative();
    }
    setupGoSerialEvents();
    await refreshSerialChooseList();
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
}

async function openGoSerialPort(path) {
    setupGoSerialEvents();
    if (serialPort) {
        await disconnectSerialPort({ clearSaved: false });
    }
    const baudRate = getSelectedBaudrate();
    await window.go.main.App.SerialOpen(path, baudRate);
    await window.go.main.App.SerialSetRTS(false);
    serialPort = {
        _go: true,
        path: path,
        readable: {},
        writable: {},
        getInfo: () => ({ path }),
        setSignals: async ({ requestToSend }) => {
            await window.go.main.App.SerialSetRTS(!!requestToSend);
        },
        close: async () => {
            await window.go.main.App.SerialClose();
        },
    };
    serialReader = null;
    serialWriter = { write: async (data) => sendSerial(data) };
    rtsAsserted = false;
    saveLastSerialPortPath(path);
    updateSelectedPortDisplay(serialPort);
    updateRtsButton();
    document.getElementById('selectSerialPort').classList.add('negative');
    document.querySelector('#selectSerialPort i').className = 'unlink icon';
    const selectedPortElem = document.getElementById('selectedPort');
    if (selectedPortElem) selectedPortElem.textContent = path;
}

async function openSerialPortHandle(port) {
    try {
        if (port && port._go) {
            await openGoSerialPort(port.path);
            setTimeout(async () => {
                $.toast({
                    message: I18N.t('serial.initRemoteHid'),
                    showProgress: 'bottom',
                    classProgress: 'green',
                    displayTime: 800,
                });
                await controller.softReset();
            }, 100);
            return true;
        }

        if (serialPort) {
            await disconnectSerialPort({ clearSaved: false });
        }
        serialPort = port;
        const baudRate = getSelectedBaudrate();
        await serialPort.open({ baudRate: baudRate });
        serialReader = serialPort.readable.getReader();
        serialWriter = serialPort.writable.getWriter();
        await serialPort.setSignals({ requestToSend: false });
        rtsAsserted = false;
        // Web Serial has no stable COM path; remember that auto-reconnect is desired
        saveLastSerialPortPath('web-serial');
        updateSelectedPortDisplay(serialPort);
        updateRtsButton();

        document.getElementById('selectSerialPort').classList.add('negative');
        document.querySelector('#selectSerialPort i').className = 'unlink icon';

        readSerialLoop();

        setTimeout(async () => {
            $.toast({
                message: I18N.t('serial.initRemoteHid'),
                showProgress: 'bottom',
                classProgress: 'green',
                displayTime: 800,
            });
            await controller.softReset();
        }, 100);
        return true;
    } catch (e) {
        console.error('Failed to open serial port:', e);
        updateSelectedPortDisplay(null);
        updateRtsButton();
        if (e && e.name !== 'NotFoundError' && window.$) {
            $('body').toast({
                message: '<i class="warning icon"></i> ' + I18N.t('serial.openFailed', {
                    error: (e && e.message) ? e.message : I18N.t('serial.retry')
                }),
                class: 'warning'
            });
        }
        return false;
    } finally {
        selectingSerialPort = false;
    }
}

// Native system picker (browser fallback only)
async function requestSerialPortNative() {
    if (isGoSerialBackend()) {
        await refreshSerialChooseList();
        return false;
    }
    try {
        if (serialPort) {
            await disconnectSerialPort();
        }
        const port = await navigator.serial.requestPort({ filters: DEZKVM_SERIAL_FILTERS });
        if (!isDezKVMSerialPort(port)) {
            try { await port.forget?.(); } catch (_) {}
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
    const cancelBtn = document.getElementById('serialChooseCancelBtn');
    const browseBtn = document.getElementById('serialChooseBrowseBtn');
    const modal = document.getElementById('serialChooseModal');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
            hideSerialChooseModal();
            selectingSerialPort = false;
        });
    }
    if (browseBtn) {
        browseBtn.addEventListener('click', async () => {
            if (isGoSerialBackend()) {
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
setupSerialChooseModal();
setupGoSerialEvents();

// Auto-reconnect last serial port shortly after startup (wait for Go bindings)
setTimeout(() => { tryAutoConnectLastSerialPort(); }, 400);
setTimeout(() => { tryAutoConnectLastSerialPort(); }, 1200);

// Disconnect serial port. clearSaved=true when user explicitly disconnects.
async function disconnectSerialPort(options = {}) {
    const clearSaved = options.clearSaved !== false;
    try {
        if (serialPort && serialPort._go) {
            await window.go.main.App.SerialClose();
            serialPort = null;
            serialReader = null;
            serialWriter = null;
        } else {
            if (serialReader) {
                await serialReader.cancel();
                serialReader.releaseLock();
                serialReader = null;
            }
            if (serialWriter) {
                serialWriter.releaseLock();
                serialWriter = null;
            }
            if (serialPort) {
                await serialPort.close();
                serialPort = null;
            }
        }
    } catch (e) {}
    if (clearSaved) {
        clearLastSerialPortPath();
    }
    updateSelectedPortDisplay(null);
    updateRtsButton();
}

async function tryAutoConnectLastSerialPort() {
    if (serialPort || selectingSerialPort) return false;
    const saved = getSavedSerialPortPath();
    if (!saved) return false;

    selectingSerialPort = true;
    try {
        if (isGoSerialBackend()) {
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
            const ok = await openSerialPortHandle({ _go: true, path, name: match.name || match.Name || path });
            if (ok && window.$) {
                $('body').toast({
                    message: '<i class="usb icon"></i> ' + I18N.t('serial.autoConnectedPath', { path: path })
                });
            }
            return !!ok;
        }

        if (navigator.serial && navigator.serial.getPorts) {
            const ports = (await navigator.serial.getPorts()).filter(isDezKVMSerialPort);
            if (!ports.length) {
                clearLastSerialPortPath();
                return false;
            }
            const ok = await openSerialPortHandle(ports[0]);
            if (ok && window.$) {
                $('body').toast({
                    message: '<i class="usb icon"></i> ' + I18N.t('serial.autoConnected')
                });
            }
            return !!ok;
        }
    } catch (e) {
        console.warn('auto-connect serial failed:', e);
        return false;
    } finally {
        selectingSerialPort = false;
    }
    return false;
}

// Read loop for incoming serial data (Web Serial only; Go uses events)
async function readSerialLoop() {
    while (serialPort && serialReader) {
        try {
            const { value, done } = await serialReader.read();
            if (done) break;
            if (value) {
                serialReadBuffer.push(...value);
            }
        } catch (e) {
            break;
        }
    }
}

// Send data over serial
async function sendSerial(data) {
    if (serialPort && serialPort._go) {
        const bytes = data instanceof Uint8Array ? Array.from(data) : Array.from(new Uint8Array(data));
        await window.go.main.App.SerialWrite(bytes);
        return;
    }
    if (!serialWriter) throw new Error('Serial port not open');
    await serialWriter.write(data);
}

// Button event to select serial port
document.getElementById('selectSerialPort').addEventListener('click', function(){
    if (serialPort) {
        disconnectSerialPort();
        document.getElementById('selectSerialPort').classList.remove('negative');
        document.querySelector('#selectSerialPort i').className = 'keyboard icon';
    } else {
        requestSerialPort();
    }
});

/*
    CH9329 HID bytecode converter
*/
function resizeTouchscreenToVideo() {
    const video = document.getElementById('video');
    const touchscreen = document.getElementById('touchscreen');
    if (video && touchscreen) {
        const rect = video.getBoundingClientRect();
        const resolution = getResolutionFromCurrentStream();
        // Dynamically get video resolution and aspect ratio
        let aspectRatio = 16 / 9; // default
        if (resolution && resolution.width && resolution.height) {
            aspectRatio = resolution.width / resolution.height;
        }
        let displayWidth = rect.width;
        let displayHeight = rect.height;
        let offsetX = 0;
        let offsetY = 0;

        // Calculate the actual displayed video area (may be letterboxed/pillarboxed)
        if (rect.width / rect.height > aspectRatio) {
            // Pillarbox: black bars left/right
            displayHeight = rect.height;
            displayWidth = rect.height * aspectRatio;
            offsetX = rect.left + (rect.width - displayWidth) / 2;
            offsetY = rect.top;
        } else {
            // Letterbox: black bars top/bottom
            displayWidth = rect.width;
            displayHeight = rect.width / aspectRatio;
            offsetX = rect.left;
            offsetY = rect.top + (rect.height - displayHeight) / 2;
        }

        touchscreen.style.position = 'absolute';
        touchscreen.style.left = offsetX + 'px';
        touchscreen.style.top = offsetY + 'px';
        touchscreen.style.width = displayWidth + 'px';
        touchscreen.style.height = displayHeight + 'px';
        touchscreen.width = displayWidth;
        touchscreen.height = displayHeight;
    }
}

// Call on load and on resize
window.addEventListener('resize', resizeTouchscreenToVideo);
window.addEventListener('DOMContentLoaded', resizeTouchscreenToVideo);
setTimeout(resizeTouchscreenToVideo, 1000); // Also after 1s to ensure video is loaded

class HIDController {
    constructor() {
        this.hidState = {
            MouseButtons: 0x00,
            MousePosition: { x: 0, y: 0 }, //Only use in absolute mode
            Modkey: 0x00,
            KeyboardButtons: [0, 0, 0, 0, 0, 0]
        };
        this.Config = {
            ScrollSensitivity: 1,
            AbsoluteMode: true
        };
        // Tail of the transaction queue: every request/reply exchange runs
        // after the previous one so they never share serialReadBuffer
        this._txChain = Promise.resolve();
        // Token of the current exclusive session (see runExclusive), or null
        this._exclusiveOwner = null;
    }

    // Runs fn(owner) with exclusive use of the HID link. While it runs, sends
    // that do not pass the owner token are dropped, so mouse moves, the mouse
    // jiggler etc. cannot interleave with a scripted sequence of reports.
    async runExclusive(fn) {
        if (this._exclusiveOwner) throw new Error('HID link is busy');
        const owner = {};
        this._exclusiveOwner = owner;
        try {
            await this._txChain; // let in-flight transactions finish first
            return await fn(owner);
        } finally {
            this._exclusiveOwner = null;
        }
    }

    // Calculates checksum for a given array of bytes
    calcChecksum(arr) {
        return arr.reduce((sum, b) => (sum + b) & 0xFF, 0);
    }

    // Soft reset the CH9329 chip
    async softReset() {
        if (!serialPort || !serialPort.readable || !serialPort.writable) {
            throw new Error('Serial port not open');
        }
        const packet = [
            0x57, 0xAB, 0x00, 0x0F, 0x00, 0x00 // checksum placeholder
        ];
        packet[5] = this.calcChecksum(packet.slice(0, 5));
        await this.sendPacketAndWait(packet, 0x0F);
    }

    // Sends a packet over serial and waits for a reply with a specific command code.
    // Transactions are serialized; during an exclusive session (runExclusive)
    // only callers passing the session's owner token are sent.
    sendPacketAndWait(packet, replyCmd, owner) {
        if (this._exclusiveOwner && owner !== this._exclusiveOwner) {
            return Promise.resolve({ success: false, dropped: true });
        }
        const run = () => this._transact(packet, replyCmd);
        const result = this._txChain.then(run, run);
        this._txChain = result.catch(() => {});
        return result;
    }

    async _transact(packet, replyCmd) {
        const timeout = 300; // 300ms timeout
        const succReplyByte = replyCmd | 0x80;
        const errorReplyByte = replyCmd | 0xC0;
        // Success example for cmd 0x04: 57 AB 00 84 01 00 87
        // Header is 57 AB 00, we can skip that
        // then the 0x84 is the replyCmd | 0x80 (or if error, 0xC4)
        // 0x01 is the data length (1 byte)
        // 0x00 is the data (success)
        // 0x87 is the checksum
        serialReadBuffer = [];
        await sendSerial(new Uint8Array(packet));

        // Wait for reply with timeout
        const startTime = Date.now();
        while (Date.now() - startTime < timeout) {
            // Look for reply packet in buffer
            // Expected format: 57 AB 00 [replyByte] [length] [data...] [checksum]
            if (serialReadBuffer.length >= 7) {
                // Find header 57 AB 00
                for (let i = 0; i <= serialReadBuffer.length - 7; i++) {
                    if (serialReadBuffer[i] === 0x57 && 
                        serialReadBuffer[i + 1] === 0xAB && 
                        serialReadBuffer[i + 2] === 0x00) {
                        
                        const replyByte = serialReadBuffer[i + 3];
                        const dataLength = serialReadBuffer[i + 4];
                        
                        // Check if we have the complete packet
                        const packetLength = 5 + dataLength + 1; // header(3) + replyByte(1) + length(1) + data + checksum(1)
                        if (i + packetLength <= serialReadBuffer.length) {
                            // Verify checksum
                            const checksumIndex = i + packetLength - 1;
                            const receivedChecksum = serialReadBuffer[checksumIndex];
                            const calculatedChecksum = this.calcChecksum(serialReadBuffer.slice(i, checksumIndex));
                            
                            if (receivedChecksum === calculatedChecksum) {
                                // Check if it's the expected reply
                                if (replyByte === succReplyByte) {
                                    // Success reply
                                    const data = serialReadBuffer.slice(i + 5, i + 5 + dataLength);
                                    // Clear processed bytes from buffer
                                    serialReadBuffer.splice(0, i + packetLength);
                                    return Promise.resolve({ success: true, data });
                                } else if (replyByte === errorReplyByte) {
                                    // Error reply
                                    const errorCode = dataLength > 0 ? serialReadBuffer[i + 5] : 0xFF;
                                    serialReadBuffer.splice(0, i + packetLength);
                                    return Promise.reject(new Error(`HID command error: 0x${errorCode.toString(16)}`))
                                }
                            }
                        }
                    }
                }
            }
            // Wait a bit before checking again
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        
        // Timeout - clear buffer and resolve (fallback to old behavior)
        serialReadBuffer = [];
        return Promise.resolve({ success: false, timeout: true });
    }

    // Mouse move absolute
    async MouseMoveAbsolute(xLSB, xMSB, yLSB, yMSB) {
        if (!serialPort || !serialPort.readable || !serialPort.writable) {
            return;
        }
        let packet = [
            0x57, 0xAB, 0x00, 0x04, 0x07, 0x02,
            this.hidState.MouseButtons,
            xLSB,
            xMSB,
            yLSB,
            yMSB,
            0x00, // Scroll
            0x00  // Checksum placeholder
        ];
        packet[12] = this.calcChecksum(packet.slice(0, 12));
        await this.sendPacketAndWait(packet, 0x04);
    }

    // Mouse move relative
    async MouseMoveRelative(dx, dy, wheel) {
         if (!serialPort || !serialPort.readable || !serialPort.writable) {
            return;
        }
        // Ensure 0x80 is not used
        if (dx === 0x80) dx = 0x81;
        if (dy === 0x80) dy = 0x81;
        let packet = [
            0x57, 0xAB, 0x00, 0x05, 0x05, 0x01,
            this.hidState.MouseButtons,
            dx,
            dy,
            wheel,
            0x00 // Checksum placeholder
        ];
        packet[10] = this.calcChecksum(packet.slice(0, 10));
        await this.sendPacketAndWait(packet, 0x05);
    }

    // Mouse button press
    async MouseButtonPress(button) {
        switch (button) {
            case 0x01: // Left
                this.hidState.MouseButtons |= 0x01;
                break;
            case 0x02: // Right
                this.hidState.MouseButtons |= 0x02;
                break;
            case 0x03: // Middle
                this.hidState.MouseButtons |= 0x04;
                break;
            default:
                throw new Error("invalid opcode for mouse button press");
        }
        if (this.Config.AbsoluteMode) {
            await this.MouseMoveAbsolute(this.hidState.MousePosition.x & 0xFF, (this.hidState.MousePosition.x >> 8) & 0xFF, this.hidState.MousePosition.y & 0xFF, (this.hidState.MousePosition.y >> 8) & 0xFF);
        }else{
            await this.MouseMoveRelative(0, 0, 0);
        }
    }

    // Mouse button release
    async MouseButtonRelease(button) {
        switch (button) {
            case 0x00: // Release all
                this.hidState.MouseButtons = 0x00;
                break;
            case 0x01: // Left
                this.hidState.MouseButtons &= ~0x01;
                break;
            case 0x02: // Right
                this.hidState.MouseButtons &= ~0x02;
                break;
            case 0x03: // Middle
                this.hidState.MouseButtons &= ~0x04;
                break;
            default:
                throw new Error("invalid opcode for mouse button release");
        }
        if (this.Config.AbsoluteMode) {
            await this.MouseMoveAbsolute(this.hidState.MousePosition.x & 0xFF, (this.hidState.MousePosition.x >> 8) & 0xFF, this.hidState.MousePosition.y & 0xFF, (this.hidState.MousePosition.y >> 8) & 0xFF);
        }else{
            await this.MouseMoveRelative(0, 0, 0);
        }
    }

    // Mouse scroll
    async MouseScroll(tilt) {
        if (tilt === 0) return;
        let wheel;
        if (tilt < 0) {
            wheel = this.Config.ScrollSensitivity;
        } else {
            wheel = 0xFF - this.Config.ScrollSensitivity;
        }
        await this.MouseMoveRelative(0, 0, wheel);
    }

    // --- Keyboard Emulation ---

    // Convert a modifier keycode to its HID modifier byte bit.
    // 91/92 are Left/Right Windows (or macOS Left/Right Command); 93 is what
    // some macOS browsers report for the right Command key.
    modifierBitFor(keycode, isRight) {
        const MOD_LCTRL = 0x01, MOD_LSHIFT = 0x02, MOD_LALT = 0x04, MOD_LGUI = 0x08;
        const MOD_RCTRL = 0x10, MOD_RSHIFT = 0x20, MOD_RALT = 0x40, MOD_RGUI = 0x80;
        switch (keycode) {
            case 17: return isRight ? MOD_RCTRL : MOD_LCTRL;
            case 16: return isRight ? MOD_RSHIFT : MOD_LSHIFT;
            case 18: return isRight ? MOD_RALT : MOD_LALT;
            case 91: return isRight ? MOD_RGUI : MOD_LGUI;
            case 92:
            case 93: return MOD_RGUI;
            default: return 0;
        }
    }

    // Set modifier key (Ctrl, Shift, Alt, GUI)
    async SetModifierKey(keycode, isRight) {
        const modifierBit = this.modifierBitFor(keycode, isRight);
        if (!modifierBit) throw new Error("Not a modifier key");
        this.hidState.Modkey |= modifierBit;
        await this.keyboardSendKeyCombinations();
    }

    // Unset modifier key (Ctrl, Shift, Alt, GUI)
    async UnsetModifierKey(keycode, isRight) {
        const modifierBit = this.modifierBitFor(keycode, isRight);
        if (!modifierBit) throw new Error("Not a modifier key");
        this.hidState.Modkey &= ~modifierBit;
        await this.keyboardSendKeyCombinations();
    }

    // Release all keyboard state (modifiers + 6-key array). Used when the page
    // loses focus, because the keyup for keys like Windows/Command can be
    // swallowed by the local OS (Start menu), which would otherwise leave the
    // remote side holding a stuck modifier.
    async ReleaseAllKeys() {
        const hasState = this.hidState.Modkey !== 0 ||
            this.hidState.KeyboardButtons.some(k => k !== 0);
        if (!hasState) return;
        this.hidState.Modkey = 0;
        this.hidState.KeyboardButtons = [0, 0, 0, 0, 0, 0];
        if (!serialPort || !serialPort.readable || !serialPort.writable) return;
        try {
            await this.keyboardSendKeyCombinations();
        } catch (_) {}
    }

    // Send a keyboard press by JavaScript keycode
    async SendKeyboardPress(keycode) {
        const hid = this.javaScriptKeycodeToHIDOpcode(keycode);
        if (hid === 0x00) throw new Error("Unsupported keycode: " + keycode);
        // Already pressed?
        for (let i = 0; i < 6; i++) {
            if (this.hidState.KeyboardButtons[i] === hid) return;
        }
        // Find empty slot
        for (let i = 0; i < 6; i++) {
            if (this.hidState.KeyboardButtons[i] === 0x00) {
                this.hidState.KeyboardButtons[i] = hid;
                await this.keyboardSendKeyCombinations();
                return;
            }
        }
        throw new Error("No space left in keyboard state to press key: " + keycode);
    }

    // Send a keyboard release by JavaScript keycode
    async SendKeyboardRelease(keycode) {
        const hid = this.javaScriptKeycodeToHIDOpcode(keycode);
        if (hid === 0x00) throw new Error("Unsupported keycode: " + keycode);
        for (let i = 0; i < 6; i++) {
            if (this.hidState.KeyboardButtons[i] === hid) {
                this.hidState.KeyboardButtons[i] = 0x00;
                await this.keyboardSendKeyCombinations();
                return;
            }
        }
        // Not pressed, do nothing
    }

    // Send the current key combinations (modifiers + up to 6 keys)
    async keyboardSendKeyCombinations() {
        const packet = [
            0x57, 0xAB, 0x00, 0x02, 0x08,
            this.hidState.Modkey, 0x00,
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x00
        ];
        for (let i = 0; i < 6; i++) {
            packet[7 + i] = this.hidState.KeyboardButtons[i] || 0x00;
        }
        packet[13] = this.calcChecksum(packet.slice(0, 13));
        await this.sendPacketAndWait(packet, 0x02);
    }

    // Convert JavaScript keycode to HID keycode
    javaScriptKeycodeToHIDOpcode(keycode) {
        // Letters A-Z
        if (keycode >= 65 && keycode <= 90) return (keycode - 65) + 0x04;
        // Numbers 1-9 (top row, not numpad)
        if (keycode >= 49 && keycode <= 57) return (keycode - 49) + 0x1E;
        // F1 to F12
        if (keycode >= 112 && keycode <= 123) return (keycode - 112) + 0x3A;
        switch (keycode) {
            case 8: return 0x2A; // Backspace
            case 9: return 0x2B; // Tab
            case 13: return 0x28; // Enter
            case 16: return 0xE1; // Left shift
            case 17: return 0xE0; // Left Ctrl
            case 18: return 0xE2; // Left Alt
            case 19: return 0x48; // Pause
            case 20: return 0x39; // Caps Lock
            case 27: return 0x29; // Escape
            case 32: return 0x2C; // Spacebar
            case 33: return 0x4B; // Page Up
            case 34: return 0x4E; // Page Down
            case 35: return 0x4D; // End
            case 36: return 0x4A; // Home
            case 37: return 0x50; // Left Arrow
            case 38: return 0x52; // Up Arrow
            case 39: return 0x4F; // Right Arrow
            case 40: return 0x51; // Down Arrow
            case 44: return 0x46; // Print Screen or F13 (Firefox)
            case 45: return 0x49; // Insert
            case 46: return 0x4C; // Delete
            case 48: return 0x27; // 0 (not Numpads)
            case 59: return 0x33; // ';'
            case 61: return 0x2E; // '='
            case 91: return 0xE3; // Left GUI (Windows)
            case 92: return 0xE7; // Right GUI
            case 93: return 0x65; // Menu key
            case 96: return 0x62; // 0 (Numpads)
            case 97: return 0x59; // 1 (Numpads)
            case 98: return 0x5A; // 2 (Numpads)
            case 99: return 0x5B; // 3 (Numpads)
            case 100: return 0x5C; // 4 (Numpads)
            case 101: return 0x5D; // 5 (Numpads)
            case 102: return 0x5E; // 6 (Numpads)
            case 103: return 0x5F; // 7 (Numpads)
            case 104: return 0x60; // 8 (Numpads)
            case 105: return 0x61; // 9 (Numpads)
            case 106: return 0x55; // * (Numpads)
            case 107: return 0x57; // + (Numpads)
            case 109: return 0x56; // - (Numpads)
            case 110: return 0x63; // dot (Numpads)
            case 111: return 0x54; // divide (Numpads)
            case 144: return 0x53; // Num Lock
            case 145: return 0x47; // Scroll Lock
            case 146: return 0x58; // Numpad enter
            case 173: return 0x2D; // -
            case 186: return 0x33; // ';'
            case 187: return 0x2E; // '='
            case 188: return 0x36; // ','
            case 189: return 0x2D; // '-'
            case 190: return 0x37; // '.'
            case 191: return 0x38; // '/'
            case 192: return 0x35; // '`'
            case 219: return 0x2F; // '['
            case 220: return 0x31; // backslash
            case 221: return 0x30; // ']'
            case 222: return 0x34; // '\''
            default: return 0x00;
        }
    }
}

// Instantiate HID controller
const controller = new HIDController();
const videoOverlayElement = document.getElementById('touchscreen');

let isMouseDown = false;
let lastX = 0;
let lastY = 0;

// Mouse down
videoOverlayElement.addEventListener('mousedown', async (e) => {
    isMouseDown = true;
    lastX = e.clientX;
    lastY = e.clientY;
    if (e.button === 0) {
        await controller.MouseButtonPress(0x01); // Left
    } else if (e.button === 2) {
        await controller.MouseButtonPress(0x02); // Right
    } else if (e.button === 1) {
        await controller.MouseButtonPress(0x03); // Middle
    }
});

// Mouse up
videoOverlayElement.addEventListener('mouseup', async (e) => {
    isMouseDown = false;
    if (e.button === 0) {
        await controller.MouseButtonRelease(0x01); // Left
    } else if (e.button === 2) {
        await controller.MouseButtonRelease(0x02); // Right
    } else if (e.button === 1) {
        await controller.MouseButtonRelease(0x03); // Middle
    }
});

// Relative mouse mode flag (toggled from settings.html)
let relativeMouseEnabled = false;
let relativeMouseSensitivity = 1.0;

// CTRL ↔ CMD swap flag
let ctrlCmdSwapEnabled = false;

// Swap Ctrl (17) and Meta/CMD/GUI keycodes when swap is enabled
function swapCtrlCmd(keyCode) {
    if (!ctrlCmdSwapEnabled) return keyCode;
    if (keyCode === 17) return 91;
    if (keyCode === 91 || keyCode === 92 || keyCode === 93) return 17;
    return keyCode;
}

// Modifier detection by event.key/code (Firefox may report "OS" for the
// Windows/Command key) and normalization of the GUI keyCode (the right
// Command key on macOS can be 93; MetaRight is normalized to right Windows 92).
function isModifierKeyEvent(e) {
    return e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' ||
        e.key === 'Meta' || e.key === 'OS' ||
        e.code === 'MetaLeft' || e.code === 'MetaRight' ||
        e.code === 'OSLeft' || e.code === 'OSRight';
}

function modifierKeyCodeFromEvent(e) {
    if (e.code === 'MetaRight' || e.code === 'OSRight') return 92;
    if (e.code === 'MetaLeft' || e.code === 'OSLeft') return 91;
    if (e.key === 'Meta' || e.key === 'OS') return (e.keyCode === 92 || e.keyCode === 93) ? 92 : 91;
    return e.keyCode;
}

/* =======================================================================
 * Stacked Keys
 * Lets the user build a key combination one key at a time (press & release
 * each key) and then send them all together in a single HID report. This
 * makes it possible to send combos the local OS would otherwise capture
 * itself (e.g. Ctrl + Alt + Del) without the host browser intercepting them.
 * ===================================================================== */
let stackKeysEnabled = true;            // master on/off for the Stacked Keys feature
let stackKeyToggleCode = 'ShiftRight';  // e.code of the toggle key (configurable)
let stackKeyLongPressMs = 1000;         // long-press to enter; 0 = short press enters
let stackModeActive = false;
let stackedKeys = [];                   // [{keyCode, location, isModifier, label}]
let _stackToggleDown = false;
let _stackToggleTimer = null;
let _stackActivatedByHold = false;
let _stackToggleModifierForwarded = false; // toggle key forwarded live as a modifier
let _stackToggleModInfo = null;            // {keyCode, isRight} of the forwarded modifier
const MAX_STACKED_REGULAR_KEYS = 6;     // HID report supports up to 6 simultaneous keys

function setStackKeysEnabled(enabled) {
    stackKeysEnabled = !!enabled;
    if (!stackKeysEnabled) {
        // Cancel any in-progress trigger or active session when disabling
        if (_stackToggleTimer) {
            clearTimeout(_stackToggleTimer);
            _stackToggleTimer = null;
        }
        hideStackTrigger();
        if (stackModeActive) exitStackMode(false);
        _stackToggleDown = false;
        _stackToggleModifierForwarded = false;
    }
}

function setStackKeyToggle(code) {
    if (typeof code === 'string' && code.length > 0) {
        stackKeyToggleCode = code;
    }
    // Changing the toggle key cancels any in-progress stack session
    if (stackModeActive) exitStackMode(false);
}

function setStackKeyLongPress(seconds) {
    let s = parseFloat(seconds);
    if (isNaN(s) || s < 0) s = 0;
    stackKeyLongPressMs = Math.round(s * 1000);
}

function isStackToggleEvent(e) {
    return e.code === stackKeyToggleCode;
}

function isModifierKeyName(key) {
    return key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta' || key === 'OS';
}

function formatStackKeyLabel(e) {
    const right = e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
    switch (e.key) {
        case 'Control': return right ? 'RCtrl' : 'Ctrl';
        case 'Shift':   return right ? 'RShift' : 'Shift';
        case 'Alt':     return right ? 'RAlt' : 'Alt';
        case 'Meta':
        case 'OS':      return right ? 'RWin' : 'Win';
        case ' ':       return 'Space';
        case 'Delete':  return 'Del';
        case 'Escape':  return 'Esc';
        case 'Enter':   return 'Enter';
        case 'Tab':     return 'Tab';
        case 'Backspace': return 'Bksp';
        case 'ArrowUp':    return '↑';
        case 'ArrowDown':  return '↓';
        case 'ArrowLeft':  return '←';
        case 'ArrowRight': return '→';
    }
    if (typeof e.key === 'string' && e.key.length === 1) return e.key.toUpperCase();
    return e.key;
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderStackedKeys() {
    const disp = document.getElementById('stackedKeysDisplay');
    if (!disp) return;
    let chips;
    if (stackedKeys.length === 0) {
        chips = '<span class="stacked-keys-empty">' + I18N.t('stacked.empty') + '</span>';
    } else {
        chips = stackedKeys.map(k =>
            `<span class="stacked-key-chip">${escapeHtml(k.label)}</span>`
        ).join('');
    }
    disp.innerHTML =
        '<div class="stacked-keys-title"><span class="dot"></span> ' + I18N.t('stacked.title') + '</div>' +
        `<div class="stacked-keys-chips">${chips}</div>` +
        '<div class="stacked-keys-hint">' + I18N.t('stacked.hint') + '</div>';
}

// Show the long-press trigger indicator and animate its fill over `duration` ms.
function showStackTrigger(duration) {
    const el = document.getElementById('stackTriggerIndicator');
    if (!el) return;
    const fill = el.querySelector('.fill');
    el.style.display = 'block';
    if (fill) {
        fill.style.transition = 'none';
        fill.style.width = '0%';
        void fill.offsetWidth; // force reflow so the transition restarts
        fill.style.transition = `width ${duration}ms linear`;
        fill.style.width = '100%';
    }
}

function hideStackTrigger() {
    const el = document.getElementById('stackTriggerIndicator');
    if (!el) return;
    const fill = el.querySelector('.fill');
    el.style.display = 'none';
    if (fill) {
        fill.style.transition = 'none';
        fill.style.width = '0%';
    }
}

function enterStackMode() {
    stackModeActive = true;
    stackedKeys = [];
    renderStackedKeys();
    const disp = document.getElementById('stackedKeysDisplay');
    if (disp) disp.style.display = 'flex';
}

async function exitStackMode(send) {
    const keys = stackedKeys.slice();
    stackModeActive = false;
    stackedKeys = [];
    _stackActivatedByHold = false;
    const disp = document.getElementById('stackedKeysDisplay');
    if (disp) disp.style.display = 'none';
    if (send && keys.length > 0) {
        await sendStackedKeys(keys);
    }
}

function addStackedKey(e) {
    const isModifier = isModifierKeyName(e.key);
    if (!isModifier) {
        const regularCount = stackedKeys.filter(k => !k.isModifier).length;
        if (regularCount >= MAX_STACKED_REGULAR_KEYS) {
            $('body').toast({
                message: '<i class="exclamation triangle icon"></i> ' + I18N.t('stacked.limit', { count: MAX_STACKED_REGULAR_KEYS }),
                class: 'warning'
            });
            return;
        }
    }
    stackedKeys.push({
        keyCode: isModifier ? modifierKeyCodeFromEvent(e) : e.keyCode,
        location: e.location,
        isModifier: isModifier,
        label: formatStackKeyLabel(e),
    });
    renderStackedKeys();
}

function undoStackedKey() {
    stackedKeys.pop();
    renderStackedKeys();
}

// Press all stacked keys together, then release them.
async function sendStackedKeys(keys) {
    if (!controller) return;
    const mods = keys.filter(k => k.isModifier);
    const regular = keys.filter(k => !k.isModifier).slice(0, MAX_STACKED_REGULAR_KEYS);
    const pressedMods = [];
    const pressedRegular = [];
    try {
        for (const m of mods) {
            const code = swapCtrlCmd(m.keyCode);
            const right = m.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
            await controller.SetModifierKey(code, right);
            pressedMods.push({ code, right });
        }
        for (const r of regular) {
            await controller.SendKeyboardPress(r.keyCode);
            pressedRegular.push(r);
        }
        // Brief hold so the host registers the combination
        await new Promise(res => setTimeout(res, 50));
    } catch (err) {
        console.error('Failed to send stacked keys:', err);
    } finally {
        // Always release whatever was pressed, even if one step failed.
        for (const r of pressedRegular.reverse()) {
            await controller.SendKeyboardRelease(r.keyCode).catch(() => {});
        }
        for (const m of pressedMods.reverse()) {
            await controller.UnsetModifierKey(m.code, m.right).catch(() => {});
        }
    }
}

// Forward the toggle key as a normal tap (used when a short tap doesn't reach
// the long-press threshold, so the configured key still works normally).
async function forwardToggleKeyTap(e) {
    if (!controller) return;
    try {
        if (isModifierKeyName(e.key)) {
            const isRight = e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
            const code = modifierKeyCodeFromEvent(e);
            await controller.SetModifierKey(swapCtrlCmd(code), isRight);
            await controller.UnsetModifierKey(swapCtrlCmd(code), isRight);
        } else {
            await controller.SendKeyboardPress(e.keyCode);
            await controller.SendKeyboardRelease(e.keyCode);
        }
    } catch (err) {
        // Ignore unsupported keys
    }
}

// Returns true if the keydown was consumed by the Stacked Keys feature.
function handleStackKeydown(e) {
    if (!stackKeysEnabled) return false;
    if (isStackToggleEvent(e)) {
        e.preventDefault();
        if (_stackToggleDown) return true; // ignore auto-repeat
        _stackToggleDown = true;
        if (!stackModeActive && stackKeyLongPressMs > 0) {
            // In long-press mode the toggle key keeps working normally for short
            // presses. If it is a modifier (e.g. Right Shift) forward it live so
            // combos like Right Shift + letter still produce capitals.
            if (isModifierKeyName(e.key) && controller) {
                _stackToggleModifierForwarded = true;
                _stackToggleModInfo = {
                    keyCode: modifierKeyCodeFromEvent(e),
                    isRight: e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT,
                };
                controller.SetModifierKey(swapCtrlCmd(_stackToggleModInfo.keyCode), _stackToggleModInfo.isRight).catch(() => {});
            }
            // Show the filling pill indicator while the long-press is in progress
            showStackTrigger(stackKeyLongPressMs);
            _stackToggleTimer = setTimeout(() => {
                _stackToggleTimer = null;
                hideStackTrigger();
                // Release the live-forwarded modifier before entering stack mode
                if (_stackToggleModifierForwarded && controller) {
                    controller.UnsetModifierKey(swapCtrlCmd(_stackToggleModInfo.keyCode), _stackToggleModInfo.isRight).catch(() => {});
                    _stackToggleModifierForwarded = false;
                }
                enterStackMode();
                _stackActivatedByHold = true;
            }, stackKeyLongPressMs);
        }
        return true;
    }
    if (stackModeActive) {
        e.preventDefault();
        if (e.repeat) return true;
        if (e.key === 'Escape') {
            exitStackMode(false);
        } else if (e.key === 'Backspace') {
            undoStackedKey();
        } else {
            addStackedKey(e);
        }
        return true;
    }
    return false;
}

// Returns true if the keyup was consumed by the Stacked Keys feature.
function handleStackKeyup(e) {
    if (!stackKeysEnabled) return false;
    if (isStackToggleEvent(e)) {
        e.preventDefault();
        _stackToggleDown = false;
        if (_stackToggleTimer) {
            clearTimeout(_stackToggleTimer);
            _stackToggleTimer = null;
        }
        hideStackTrigger();
        if (stackModeActive) {
            if (_stackActivatedByHold) {
                // Release of the activating long-press; stay in stack mode
                _stackActivatedByHold = false;
            } else {
                // Short press while in stack mode -> send the stack
                exitStackMode(true);
            }
        } else if (stackKeyLongPressMs === 0) {
            // Long-press disabled: a tap enters stack mode
            enterStackMode();
        } else if (_stackToggleModifierForwarded) {
            // Short tap of a modifier toggle key -> complete its normal release
            if (controller) {
                controller.UnsetModifierKey(swapCtrlCmd(_stackToggleModInfo.keyCode), _stackToggleModInfo.isRight).catch(() => {});
            }
            _stackToggleModifierForwarded = false;
        } else {
            // Short tap of a non-modifier toggle key -> forward as a normal tap
            forwardToggleKeyTap(e);
        }
        return true;
    }
    if (stackModeActive) {
        e.preventDefault();
        return true; // keys are recorded on keydown; swallow the keyup
    }
    return false;
}

// Re-request pointer lock on click when in relative mode
videoOverlayElement.addEventListener('click', function () {
    if (!controller.Config.AbsoluteMode && document.pointerLockElement !== videoOverlayElement) {
        videoOverlayElement.requestPointerLock();
    }
});

// Mouse moves are coalesced: HID transactions are serialized, so while one
// move is being sent later events only update the target position (absolute)
// or accumulate deltas (relative) instead of queueing a backlog of packets.
const mouseMove = { sending: false, absPending: false, dx: 0, dy: 0 };
const clampByte = (v) => Math.max(-127, Math.min(127, v)); // signed byte, skip 0x80

async function flushMouseMoves() {
    if (mouseMove.sending) return;
    mouseMove.sending = true;
    try {
        while (mouseMove.absPending || mouseMove.dx || mouseMove.dy) {
            if (mouseMove.absPending) {
                mouseMove.absPending = false;
                const { x, y } = controller.hidState.MousePosition;
                await controller.MouseMoveAbsolute(x & 0xFF, (x >> 8) & 0xFF, y & 0xFF, (y >> 8) & 0xFF);
            } else {
                const dx = clampByte(mouseMove.dx), dy = clampByte(mouseMove.dy);
                mouseMove.dx -= dx;
                mouseMove.dy -= dy;
                // Convert to unsigned byte for the HID packet
                await controller.MouseMoveRelative(dx < 0 ? 256 + dx : dx, dy < 0 ? 256 + dy : dy, 0);
            }
        }
    } finally {
        mouseMove.sending = false;
    }
}

// Mouse move – supports both absolute and relative modes
videoOverlayElement.addEventListener('mousemove', (e) => {
    if (controller.Config.AbsoluteMode) {
        // Absolute positioning
        const rect = videoOverlayElement.getBoundingClientRect();
        const offsetX = (e.clientX - rect.left) / rect.width;
        const offsetY = (e.clientY - rect.top) / rect.height;
        controller.hidState.MousePosition.x = Math.round(offsetX * 4095);
        controller.hidState.MousePosition.y = Math.round(offsetY * 4095);
        mouseMove.absPending = true;
    } else {
        // Relative positioning – use movementX/Y for pointer-locked delta.
        // Cap the backlog so a stalled link cannot cause a large jump later.
        mouseMove.dx = Math.max(-1024, Math.min(1024, mouseMove.dx + Math.round(e.movementX * relativeMouseSensitivity)));
        mouseMove.dy = Math.max(-1024, Math.min(1024, mouseMove.dy + Math.round(e.movementY * relativeMouseSensitivity)));
    }
    flushMouseMoves().catch(() => {});
});

// Context menu disable (for right click)
videoOverlayElement.addEventListener('contextmenu', (e) => {
    e.preventDefault();
});

// Mouse wheel (scroll)
let invertScrollEnabled = false; // toggled from settings.html
let scrollSensitivity = 2; // Default scroll sensitivity
videoOverlayElement.addEventListener('wheel', async (e) => {
    e.preventDefault();
    let tilt = e.deltaY > 0 ? scrollSensitivity : -scrollSensitivity;
    
    // Check if scroll inversion is enabled
    if (invertScrollEnabled) {
        tilt = -tilt;
    }
    
    await controller.MouseScroll(tilt);
});

// Check if the event target is a text input element
function isTypingInInput(e) {
    const tag = e.target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
}

// Keyboard events for HID emulation
window.addEventListener('keydown', async (e) => {
    // Skip HID forwarding when typing in input fields
    if (isTypingInInput(e)) return;

    // Stacked Keys interception (must run before Ctrl+V passthrough so that
    // keys can be stacked even when a modifier is part of the combination)
    if (handleStackKeydown(e)) return;

    // Allow Ctrl+V to be handled by paste-box.js
    if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        return; // Don't prevent default, let paste event fire
    }
    
    // Ignore repeated events
    //if (e.repeat) return;
    try {
        e.preventDefault();
        // Modifier keys (including Meta/OS = Windows key / Command key)
        if (isModifierKeyEvent(e)) {
            await controller.SetModifierKey(swapCtrlCmd(modifierKeyCodeFromEvent(e)), e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT);
        } else {
            await controller.SendKeyboardPress(e.keyCode);
        }
       
    } catch (err) {
        // Ignore unsupported keys
    }
});

window.addEventListener('keyup', async (e) => {
    const modifierEvent = isModifierKeyEvent(e);
    const typing = isTypingInInput(e);
    // Skip HID forwarding when typing in input fields, but still release
    // modifiers here: a modifier may have been pressed before focus moved into
    // the input, and losing its keyup would leave it stuck on the remote side.
    if (typing && !modifierEvent) return;

    // Stacked Keys interception
    if (!typing && handleStackKeyup(e)) return;

    // Allow Ctrl+V to be handled by paste-box.js
    if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        return; // Don't prevent default
    }
    
    try {
        if (modifierEvent) {
            await controller.UnsetModifierKey(swapCtrlCmd(modifierKeyCodeFromEvent(e)), e.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT);
        } else if (!typing) {
            await controller.SendKeyboardRelease(e.keyCode);
        }
        e.preventDefault();
    } catch (err) {
        // Ignore unsupported keys
    }
});

// Keys like Windows/Command hand focus to the local OS (Start menu), so the
// keyup never reaches the page and the remote side would keep the modifier
// pressed. Release all keyboard state as soon as this window loses focus.
function releaseKeysOnBlur() {
    if (controller) controller.ReleaseAllKeys();
}
window.addEventListener('blur', releaseKeysOnBlur);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseKeysOnBlur();
});

// Baudrate change handler - reconnect with new baudrate
function setupBaudrateChangeHandler() {
    const baudrateRadios = document.querySelectorAll('input[name="baudrate"]');
    baudrateRadios.forEach(radio => {
        radio.addEventListener('change', async () => {
            if (serialPort) {
                const newBaudrate = parseInt(radio.value);
                const lastPath = (serialPort && serialPort._go && serialPort.path)
                    ? serialPort.path
                    : getSavedSerialPortPath();
                try {
                    $('body').toast({
                        message: '<i class="blue sync icon"></i> ' + I18N.t('serial.reconnecting', { baudrate: newBaudrate }),
                    });

                    await disconnectSerialPort({ clearSaved: false });
                    await new Promise(resolve => setTimeout(resolve, 100));

                    let ok = false;
                    if (isGoSerialBackend() && lastPath && lastPath !== 'web-serial') {
                        ok = await openSerialPortHandle({ _go: true, path: lastPath, name: lastPath });
                    } else {
                        ok = await tryAutoConnectLastSerialPort();
                        if (!ok) await requestSerialPort();
                    }

                    $('body').toast({
                        message: ok
                            ? '<i class="green check circle icon"></i> ' + I18N.t('serial.reconnectOk', { baudrate: newBaudrate })
                            : '<i class="exclamation icon"></i> ' + I18N.t('serial.reconnectFailed'),
                        class: ok ? undefined : 'error'
                    });
                } catch (e) {
                    console.error('Failed to reconnect with new baudrate:', e);
                    $('body').toast({
                        message: '<i class="exclamation icon"></i> ' + I18N.t('serial.reconnectFailedReload'),
                        class: 'error'
                    });
                }
            }
        });
    });
}

// Baudrate handler is initialized once from the settings.html load callback
// (see index.html). Do not add a timer here: it would bind a second listener
// to the same radios and every switch would run the reconnect twice.

// Reset HID - called from settings.html
async function resetRemoteHID() {
    try {
        await controller.softReset();
        $('body').toast({
            message: '<i class="green check circle icon"></i> ' + I18N.t('hid.softResetOk')
        });
        const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
        await delay(50);
        await controller.SetModifierKey(16, false);
        await delay(50);
        await controller.UnsetModifierKey(16, false);
        await delay(100);
        await controller.SetModifierKey(17, false);
        await delay(50);
        await controller.UnsetModifierKey(17, false);
        await delay(100);
        await controller.SetModifierKey(18, false);
        await delay(50);
        await controller.UnsetModifierKey(18, false);
    } catch (e) {
        $('body').toast({
            message: '<i class="red exclamation icon"></i> ' + I18N.t('hid.resetFailed', { error: e.message }),
            class: 'error'
        });
    }
}

function sendKeyPress(keycode, needsShift = false) {
    if (!controller) return;
    
    if (needsShift) {
        controller.KeyboardButtonPress(16);
    }
    
    controller.KeyboardButtonPress(keycode);
    controller.KeyboardButtonRelease(keycode);
    
    if (needsShift) {
        controller.KeyboardButtonRelease(16);
    }
}

function cancelPasteText() {
    pasteCancelled = true;
    $('body').toast({
        message: '<i class="orange exclamation icon"></i> ' + I18N.t('paste.cancelled')
    });
}

/*
    Mouse Jiggler
    When enabled, after 30 seconds of no user activity the mouse will
    jiggle left/right every 5 seconds to prevent the remote machine from
    going to sleep.  Any user interaction stops the jiggle immediately
    and restarts the inactivity timer.
*/
(function () {
    const IDLE_TIMEOUT_MS = 30000;   // 30 seconds of inactivity before jiggling
    const JIGGLE_INTERVAL_MS = 5000; // jiggle every 5 seconds
    const JIGGLE_AMOUNT = 10;         // pixels to move left / right

    let jiggleEnabled = false;
    let idleTimer = null;
    let jiggleTimer = null;
    let jiggleDirection = 1;          // 1 = right, -1 = left

    // ---- helpers ----

    function stopJiggle() {
        if (jiggleTimer) {
            clearInterval(jiggleTimer);
            jiggleTimer = null;
        }
    }

    function resetIdleTimer() {
        // Stop any ongoing jiggle
        stopJiggle();

        // Clear previous idle timer
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }

        // Only start the idle countdown when the feature is enabled
        if (!jiggleEnabled) return;

        idleTimer = setTimeout(() => {
            // Start jiggling
            jiggleDirection = 1;
            doJiggle(); // immediate first jiggle
            jiggleTimer = setInterval(doJiggle, JIGGLE_INTERVAL_MS);
        }, IDLE_TIMEOUT_MS);
    }

    async function doJiggle() {
        if (!serialPort || !serialPort.readable || !serialPort.writable) return;
        try {
            // Move in the current direction
            let dx = JIGGLE_AMOUNT * jiggleDirection;
            if (dx < 0) dx = 256 + dx; // convert to unsigned byte
            await controller.MouseMoveRelative(dx, 0, 0);

            // Flip direction for next time so the cursor returns
            jiggleDirection *= -1;
        } catch (e) {
            // Ignore – serial port may have been closed
        }
    }

    // ---- toggle (called from settings.html) ----
    window.setMouseJigglerEnabled = function(enabled) {
        jiggleEnabled = enabled;
        if (jiggleEnabled) {
            resetIdleTimer();
        } else {
            stopJiggle();
            if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        }
    };

    // ---- user-activity listeners (reset idle timer) ----

    const activityEvents = ['mousemove', 'mousedown', 'mouseup', 'wheel', 'touchstart', 'touchmove'];
    activityEvents.forEach(evt => {
        videoOverlayElement.addEventListener(evt, () => {
            if (jiggleEnabled) resetIdleTimer();
        });
    });

    // Keyboard activity
    window.addEventListener('keydown', () => {
        if (jiggleEnabled) resetIdleTimer();
    });
    window.addEventListener('keyup', () => {
        if (jiggleEnabled) resetIdleTimer();
    });
})();


/* 
    Video and Audio Capture with Single Permission Request
*/

const MODE_LIST = [
    { width: 1920, height: 1080, frameRate: 30 },
    // MS2109 may output 25FPS when connected to a USB hub
    { width: 1920, height: 1080, frameRate: 25 },
];

const CAPTURE_RESOLUTION_AUTO = 'auto';
const CAPTURE_FRAME_RATE_AUTO = 'auto';
const CAPTURE_RESOLUTIONS = [
    { id: '1920x1080', width: 1920, height: 1080, label: '1920×1080' },
    { id: '1600x1200', width: 1600, height: 1200, label: '1600×1200' },
    { id: '1280x1024', width: 1280, height: 1024, label: '1280×1024' },
    { id: '1280x960', width: 1280, height: 960, label: '1280×960' },
    { id: '1360x768', width: 1360, height: 768, label: '1360×768' },
    { id: '1280x720', width: 1280, height: 720, label: '1280×720' },
    { id: '800x600', width: 800, height: 600, label: '800×600' },
    { id: '720x576', width: 720, height: 576, label: '720×576' },
    { id: '720x480', width: 720, height: 480, label: '720×480' },
];
const CAPTURE_FRAME_RATES = [60, 50, 30];
const CAPTURE_FRAME_RATE_DEFAULT = 30;

let captureResolutionOverride = CAPTURE_RESOLUTION_AUTO;
let captureFrameRateOverride = CAPTURE_FRAME_RATE_AUTO;
let captureModeUiSilent = false;

function setCaptureResolutionOverride(value) {
    captureResolutionOverride = value || CAPTURE_RESOLUTION_AUTO;
}

function getCaptureResolutionOverride() {
    return captureResolutionOverride;
}

function setCaptureFrameRateOverride(value) {
    if (value === CAPTURE_FRAME_RATE_AUTO || value === '' || value == null) {
        captureFrameRateOverride = CAPTURE_FRAME_RATE_AUTO;
        return;
    }
    const n = parseInt(value, 10);
    captureFrameRateOverride = Number.isFinite(n) ? n : CAPTURE_FRAME_RATE_AUTO;
}

function getCaptureFrameRateOverride() {
    return captureFrameRateOverride;
}

function findCaptureResolution(id) {
    return CAPTURE_RESOLUTIONS.find((item) => item.id === id) || null;
}

/** value: "auto" | "1920x1080@30" */
function parseCaptureModeValue(value) {
    if (!value || value === CAPTURE_RESOLUTION_AUTO) {
        return { res: CAPTURE_RESOLUTION_AUTO, fps: CAPTURE_FRAME_RATE_AUTO };
    }
    const m = String(value).match(/^(\d+x\d+)@(\d+)$/i);
    if (!m) {
        return { res: CAPTURE_RESOLUTION_AUTO, fps: CAPTURE_FRAME_RATE_AUTO };
    }
    return { res: m[1].toLowerCase(), fps: parseInt(m[2], 10) };
}

function formatCaptureModeValue(res, fps) {
    if (!res || res === CAPTURE_RESOLUTION_AUTO) return CAPTURE_RESOLUTION_AUTO;
    const rate = (fps === CAPTURE_FRAME_RATE_AUTO || fps == null || fps === '')
        ? CAPTURE_FRAME_RATE_DEFAULT
        : parseInt(fps, 10);
    if (!Number.isFinite(rate)) return CAPTURE_RESOLUTION_AUTO;
    return `${res}@${rate}`;
}

function getCaptureModeValue() {
    return formatCaptureModeValue(captureResolutionOverride, captureFrameRateOverride);
}

function applyCaptureModeValue(value) {
    const parsed = parseCaptureModeValue(value);
    setCaptureResolutionOverride(parsed.res);
    setCaptureFrameRateOverride(parsed.fps);
}

function populateCaptureModeDropdown() {
    const select = document.getElementById('captureModeDropdown');
    if (!select) return;
    const current = select.value || getCaptureModeValue();
    select.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = CAPTURE_RESOLUTION_AUTO;
    autoOpt.textContent = I18N.t('settings.display.auto');
    select.appendChild(autoOpt);
    for (const res of CAPTURE_RESOLUTIONS) {
        for (const fps of CAPTURE_FRAME_RATES) {
            const opt = document.createElement('option');
            opt.value = `${res.id}@${fps}`;
            opt.textContent = `${res.label}@${fps}`;
            select.appendChild(opt);
        }
    }
    const preferred = current && [...select.options].some((o) => o.value === current)
        ? current
        : getCaptureModeValue();
    select.value = [...select.options].some((o) => o.value === preferred)
        ? preferred
        : CAPTURE_RESOLUTION_AUTO;
}

function syncCaptureModeDropdownUi() {
    const select = document.getElementById('captureModeDropdown');
    if (!select) return;
    // Combined list has no "res@auto"; normalize legacy manual-res + auto-fps
    if (isCaptureResolutionSet() && captureFrameRateOverride === CAPTURE_FRAME_RATE_AUTO) {
        setCaptureFrameRateOverride(CAPTURE_FRAME_RATE_DEFAULT);
    }
    if (!select.options.length || select.options.length < 2) {
        populateCaptureModeDropdown();
    }
    const value = getCaptureModeValue();
    if (![...select.options].some((o) => o.value === value)) {
        populateCaptureModeDropdown();
    }
    select.value = [...select.options].some((o) => o.value === value)
        ? value
        : CAPTURE_RESOLUTION_AUTO;
    const $sel = $('#captureModeDropdown');
    if ($sel.data('module-dropdown')) {
        $sel.dropdown('set selected', select.value);
    }
}

function loadCaptureModeFromStorage() {
    try {
        const savedData = localStorage.getItem('dezkvm_settings');
        if (!savedData) return;
        const saved = JSON.parse(savedData);
        if (!saved || saved.saveToLocalStorage === false) return;
        if (typeof saved.captureResolution === 'string') {
            setCaptureResolutionOverride(saved.captureResolution);
        }
        if (saved.captureFrameRate === CAPTURE_FRAME_RATE_AUTO || typeof saved.captureFrameRate === 'number' || typeof saved.captureFrameRate === 'string') {
            setCaptureFrameRateOverride(saved.captureFrameRate);
        }
        // Combined dropdown has no "manual res + auto fps"; map that case to @30
        if (isCaptureResolutionSet() && captureFrameRateOverride === CAPTURE_FRAME_RATE_AUTO) {
            setCaptureFrameRateOverride(CAPTURE_FRAME_RATE_DEFAULT);
        }
    } catch (e) {
        // Ignore malformed storage
    }
}

function isCaptureResolutionSet() {
    return !!captureResolutionOverride && captureResolutionOverride !== CAPTURE_RESOLUTION_AUTO;
}

function buildCaptureModeList() {
    const res = findCaptureResolution(captureResolutionOverride);
    const fpsManual = captureFrameRateOverride !== CAPTURE_FRAME_RATE_AUTO
        ? [parseInt(captureFrameRateOverride, 10)].filter((n) => Number.isFinite(n))
        : null;

    // Fully automatic: keep the historical fallback list
    if (!res && !fpsManual) {
        return MODE_LIST.slice();
    }

    const resolutions = res
        ? [{ width: res.width, height: res.height }]
        : CAPTURE_RESOLUTIONS.map((item) => ({ width: item.width, height: item.height }));

    // Prefer the selected fps, then common capture-card rates (incl. hub 25fps)
    const frameRates = fpsManual
        ? fpsManual.concat([30, 60, 50, 25].filter((n) => !fpsManual.includes(n)))
        : [30, 60, 50, 25];

    const modes = [];
    const seen = new Set();
    for (const r of resolutions) {
        for (const frameRate of frameRates) {
            const key = `${r.width}x${r.height}@${frameRate}`;
            if (seen.has(key)) continue;
            seen.add(key);
            modes.push({ width: r.width, height: r.height, frameRate });
        }
    }
    return modes;
}

async function requestMediaDevicePermission() {
    // Probe with progressively looser constraints. Requiring audio+video together
    // often throws NotFoundError when there is no default microphone (common on
    // desktops with only a capture card).
    const attempts = [
        { video: true, audio: true },
        { video: true },
        { audio: true },
    ];
    let lastError = null;
    for (const constraints of attempts) {
        try {
            const stream = await window.navigator.mediaDevices.getUserMedia(constraints);
            for (const track of stream.getTracks()) {
                track.stop();
            }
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

/*
    Device matching tiers, ordered from most to least confident.

    Each tier is tried against *every* supported VID:PID pair before moving on to
    the next one. Matching pair-by-pair instead would let the first pair grab a
    device via a low confidence fallback (e.g. PID only, which is shared between
    the Original and the Gen2) and hide the exact match available on a later pair.
*/
const MATCH_TIERS = ['exact', 'pid', 'any'];

function findDevice(devices, type, vid, pid, tier) {
    // Temporary workaround for #1 - not sure why this check can't pass Ubuntu 26.04 Chrome
    // The "any" tier hands over the first device of the requested kind, so only allow
    // it on the hosts that actually need it.
    if (tier === 'any' && !isLinuxChromium()) {
        return null;
    }

    // Chrome appends (vid:pid) to the device label, the spec doesn't define
    // how to find a device with a specified VID/PID so this is all we have
    const labelSuffix = ('(' + vid + ':' + pid + ')').toLowerCase();
    const pidOnly = pid.toLowerCase();

    for (const device of devices) {
        if (device.kind !== type) {
            continue;
        }

        // Labels are compared in lower case, and trailing spaces are dropped so a
        // label like "USB Video (534d:2109) " still matches the suffix
        const label = (device.label || '').toLowerCase().trimEnd();
        if (tier === 'exact') {
            if (label.endsWith(labelSuffix)) {
                return device;
            }
        } else if (tier === 'pid') {
            // Some host drivers (e.g. RaspiOS/V4L2 on Argon ONE UP CM5, see #8) don't pass the
            // USB vid:pid through to the browser at all, labeling the device as just "2109 (V4L2)"
            // or "2109 Analog Stereo". Fall back to matching the PID alone in the label.
            if (label.includes(pidOnly)) {
                return device;
            }
        } else if (tier === 'any') {
            return device;
        }
    }
    return null;
}

const SUPPORTED_VID_PID_PAIRS = [
    { vid: '534d', pid: '2109' , product: "DezKVM-Go Original"}, // MS2109, original DezKVM-Go
    { vid: '345f', pid: '2109' , product: "DezKVM-Go Gen2"}, // DezKVM-Go gen2
];

// Auto detect the capture card from the supported VID:PID list. Returns the matched
// video/audio devices (null when nothing matched), whether the match relied on a
// fallback tier, and the product name of the pair that won.
function autoDetectCaptureDevices(devices) {
    // Give every supported VID:PID pair a chance at the current tier before
    // degrading to a less confident match, see MATCH_TIERS above.
    for (const tier of MATCH_TIERS) {
        for (const { vid, pid, product } of SUPPORTED_VID_PID_PAIRS) {
            const videoMatch = findDevice(devices, 'videoinput', vid, pid, tier);
            const audioMatch = findDevice(devices, 'audioinput', vid, pid, tier);
            if (videoMatch && audioMatch) {
                console.log(`Found video device with VID:PID ${vid}:${pid} (matched by ${tier})`);
                return {
                    videoDevice: videoMatch,
                    audioDevice: audioMatch,
                    fuzzyMatch: tier !== 'exact',
                    product: product,
                };
            }
        }
    }
    return { videoDevice: null, audioDevice: null, fuzzyMatch: false, product: null };
}

/*
    Manual Video Input Selection

    Auto detection covers the supported capture cards, but users whose host mislabels
    the device (or who want to point the viewer at a different capture card entirely)
    can override the video input from Settings > Display. The override holds a
    deviceId, or VIDEO_DEVICE_AUTO to leave it to auto detection. Only video is
    overridden - audio stays on whatever auto detection found.
*/
const VIDEO_DEVICE_AUTO = 'auto';
let videoDeviceOverride = VIDEO_DEVICE_AUTO;
// Device the selector dropdown points at. Equal to videoDeviceOverride unless the user
// is previewing a different device that has not been confirmed yet.
let pendingVideoDeviceId = VIDEO_DEVICE_AUTO;

function setVideoDeviceOverride(deviceId) {
    videoDeviceOverride = deviceId || VIDEO_DEVICE_AUTO;
    // Applying an override always clears any pending state, otherwise the selector
    // would come up looking like it has unconfirmed changes
    pendingVideoDeviceId = videoDeviceOverride;
}

function getVideoDeviceOverride() {
    return videoDeviceOverride;
}

// The settings overlay is loaded asynchronously and applies its saved values ~100ms
// later, but startStream() can run before that. Read the saved override straight from
// storage so the very first capture already uses the user's chosen device.
function loadVideoDeviceOverrideFromStorage() {
    try {
        const savedData = localStorage.getItem('dezkvm_settings');
        if (!savedData) return;
        const saved = JSON.parse(savedData);
        if (saved && saved.saveToLocalStorage !== false && typeof saved.videoDeviceOverride === 'string') {
            setVideoDeviceOverride(saved.videoDeviceOverride);
        }
    } catch (e) {
        // Malformed or unavailable storage, stay on auto detection
    }
}

function findDeviceById(devices, type, deviceId) {
    for (const device of devices) {
        if (device.kind === type && device.deviceId === deviceId) {
            return device;
        }
    }
    return null;
}

// Release the current capture session. Most hosts (V4L2 especially) only allow a
// single reader per capture device, so the old tracks have to be closed before the
// same device can be opened again when the stream is restarted or switched.
function stopCurrentStream() {
    if (window.currentStream) {
        for (const track of window.currentStream.getTracks()) {
            track.stop();
        }
        window.currentStream = null;
    }
    if (window.currentAudioStream) {
        for (const track of window.currentAudioStream.getTracks()) {
            track.stop();
        }
        window.currentAudioStream = null;
    }
    if (window.kvmAudioContext) {
        window.kvmAudioContext.close().catch(() => {});
        window.kvmAudioContext = null;
        window.kvmGainNode = null;
    }
    const video = document.getElementById('video');
    if (video) {
        video.srcObject = null;
    }
}

let streamStartInProgress = false;

async function startStream() {
    if (streamStartInProgress) {
        console.log('startStream() is already in progress, skipping duplicate call');
        return;
    }
    streamStartInProgress = true;
    try {
        // Only getUserMedia triggers the permission popup, enumerateDevices won't
        await requestMediaDevicePermission();

        const devices = await window.navigator.mediaDevices.enumerateDevices();
        const detected = autoDetectCaptureDevices(devices);
        let videoDevice = detected.videoDevice;
        let audioDevice = detected.audioDevice;
        let fuzzyMatch = detected.fuzzyMatch;
        if (detected.product) {
            productId = detected.product;
        }

        // A manually selected video input wins over auto detection
        if (videoDeviceOverride !== VIDEO_DEVICE_AUTO) {
            const selected = findDeviceById(devices, 'videoinput', videoDeviceOverride);
            if (selected) {
                videoDevice = selected;
                fuzzyMatch = false; // The user picked this device, there is nothing to second guess
                console.log(`Using manually selected video device: ${selected.label || selected.deviceId}`);
            } else {
                console.warn('Manually selected video device is no longer available, falling back to auto detection');
                $('body').toast({
                    message: '<i class="yellow warning sign icon"></i> ' + I18N.t('video.deviceUnavailable')
                });
                setVideoDeviceOverride(VIDEO_DEVICE_AUTO);
                refreshVideoDeviceSelector();
            }
        }

        if (!videoDevice) {
            console.error('MS2109 video device not found');
            $('body').toast({
                message: '<i class="red exclamation triangle icon"></i> ' + I18N.t('settings.display.toast.noDevice')
            });

            // Print all connected video devices for debugging
            console.log('Connected video devices:');
            devices.filter(d => d.kind === 'videoinput').forEach(d => console.log(`- ${d.label} (id: ${d.deviceId})`));
            return;
        }

        if (!audioDevice) {
            console.warn('MS2109 audio device not found');
        }

        if (fuzzyMatch) {
            // See #1: some host drivers (RaspiOS/V4L2) don't expose the vid:pid in the
            // device label, so the device was matched by PID substring / heuristic only.
            console.warn(`Video/audio device VID:PID could not be confirmed from the device label (label was "${videoDevice.label}"). Matched by fallback heuristic - this may not be the correct capture device.`);
            $('body').toast({
                message: '<i class="yellow warning sign icon"></i> ' + I18N.t('video.vidPidUncertain')
            });
        }

        // Close the previous session first, otherwise re-opening the same device
        // (restart, or switching back to it) is refused by the host
        stopCurrentStream();

        // Try preferred / manually selected capture modes
        const modeList = buildCaptureModeList();
        console.log('Capture mode candidates:', modeList.map((m) => `${m.width}x${m.height}@${m.frameRate}`).join(', '));
        let videoStream = null;
        let usedMode = null;
        for (const mode of modeList) {
            try {
                videoStream = await window.navigator.mediaDevices.getUserMedia({
                    video: {
                        deviceId: { exact: videoDevice.deviceId },
                        width: { exact: mode.width },
                        height: { exact: mode.height },
                        frameRate: { exact: mode.frameRate },
                    },
                });
                usedMode = mode;
                console.log(`Video stream started: ${mode.width}x${mode.height} @ ${mode.frameRate}fps`);
                break;
            } catch (e) {
                console.log(`Failed to start video stream with mode ${mode.width}x${mode.height}@${mode.frameRate}fps:`, e);
                // Continue to next mode
            }
        }

        if (!videoStream) {
            console.error('Failed to start video stream with all modes');
            alert(I18N.t('settings.display.startFailed'));
            return;
        }
        const wantedRes = findCaptureResolution(captureResolutionOverride);
        const wantedFps = captureFrameRateOverride !== CAPTURE_FRAME_RATE_AUTO
            ? parseInt(captureFrameRateOverride, 10)
            : null;
        if (usedMode && (
            (wantedRes && (usedMode.width !== wantedRes.width || usedMode.height !== wantedRes.height)) ||
            (wantedFps != null && usedMode.frameRate !== wantedFps)
        )) {
            $('body').toast({
                message: '<i class="yellow warning sign icon"></i> ' + I18N.t('video.modeFallback', {
                    mode: `${usedMode.width}×${usedMode.height}@${usedMode.frameRate}`
                }),
                class: 'warning'
            });
        }

        document.getElementById('video').srcObject = videoStream;
        window.currentStream = videoStream;

        // Log actual video settings
        const videoTrack = videoStream.getVideoTracks()[0];
        const videoSettings = videoTrack.getSettings();
        console.log(`Video stream settings: ${videoSettings.width}x${videoSettings.height} @ ${videoSettings.frameRate}fps`);

        // Start audio stream if audio device is found
        if (audioDevice) {
            try {
                const audioStream = await window.navigator.mediaDevices.getUserMedia({
                    audio: {
                        groupId: { exact: audioDevice.groupId },
                        sampleRate: 96000,
                        sampleSize: 16,
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false,
                    },
                });
                window.currentAudioStream = audioStream;

                // Create audio context for processing
                window.kvmAudioContext = new AudioContext({ sampleRate: 96000 });
                const source = window.kvmAudioContext.createMediaStreamSource(audioStream);

                // Extra Gain: boost quiet capture card audio sources
                window.kvmGainNode = window.kvmAudioContext.createGain();
                const initialGain = (typeof extraGain === 'number' && !isNaN(extraGain)) ? extraGain : 1.0;
                window.kvmGainNode.gain.value = initialGain;

                // Add audio worklet processor for channel splitting
                await window.kvmAudioContext.audioWorklet.addModule('data:application/javascript;charset=utf8,' + encodeURIComponent(`
                    class SplitProcessor extends AudioWorkletProcessor {
                        process (inputs, outputs, parameters) {
                            const input = inputs[0][0];
                            const leftOutput = outputs[0][0];
                            const rightOutput = outputs[0][1];

                            // Separate interleaved stereo audio into left and right channels
                            let i = 0;
                            while (i < input.length) {
                                // Web Audio API doesn't support sample rate conversion
                                // So we have to duplicate the samples
                                leftOutput[i] = input[i + 1];
                                leftOutput[i + 1] = input[i + 1];

                                rightOutput[i] = input[i];
                                rightOutput[i + 1] = input[i];

                                i += 2;
                            }

                            return true;
                        }
                    }

                    registerProcessor('split-processor', SplitProcessor)
                `));
                
                const processor = new AudioWorkletNode(window.kvmAudioContext, 'split-processor', {
                    numberOfInputs: 1,
                    numberOfOutputs: 1,
                });
                source.connect(window.kvmGainNode);
                window.kvmGainNode.connect(processor);
                processor.connect(window.kvmAudioContext.destination);

                // The context is recreated on every (re)start, so re-apply the mute state
                if (typeof audioEnabled !== 'undefined' && !audioEnabled) {
                    window.kvmAudioContext.suspend();
                }

                console.log('Audio stream started successfully');
            } catch (e) {
                console.error('Failed to start audio stream:', e);
                // Continue without audio
            }
        }

        // Resize touchscreen overlay after a short delay to ensure video is loaded
        setTimeout(resizeTouchscreenToVideo, 500);
    } catch (e) {
        console.error('Unable to access media devices:', e);
        alert(I18N.t('media.noAccess', { error: e.message }));
    } finally {
        streamStartInProgress = false;
    }
}

function getResolutionFromCurrentStream() {
    if (window.currentStream) {
        const track = window.currentStream.getVideoTracks()[0];
        const settings = track.getSettings();
        return { width: settings.width, height: settings.height };
    }
    return null;
}

function isWailsRuntime() {
    return !!(window.runtime && typeof window.runtime.WindowFullscreen === 'function');
}

function setFullscreenButtonIcon(isFullscreen) {
    const icon = document.querySelector('#fullscreenBtn i');
    if (icon) icon.className = isFullscreen ? 'compress icon' : 'expand icon';
}

async function isAppFullscreen() {
    if (isWailsRuntime() && typeof window.runtime.WindowIsFullscreen === 'function') {
        try {
            return !!(await window.runtime.WindowIsFullscreen());
        } catch (_) {}
    }
    return !!(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
    );
}

async function enterAppFullscreen() {
    if (isWailsRuntime()) {
        window.runtime.WindowFullscreen();
        setFullscreenButtonIcon(true);
        return;
    }
    if (document.body.requestFullscreen) await document.body.requestFullscreen();
    else if (document.body.webkitRequestFullscreen) document.body.webkitRequestFullscreen();
    else if (document.body.mozRequestFullScreen) document.body.mozRequestFullScreen();
    else if (document.body.msRequestFullscreen) document.body.msRequestFullscreen();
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
    if (await isAppFullscreen()) {
        await exitAppFullscreen();
    } else {
        await enterAppFullscreen();
    }
}

document.getElementById('fullscreenBtn').addEventListener('click', () => {
    toggleAppFullscreen();
});

document.getElementById('refreshBtn').addEventListener('click', () => {
      window.location.reload();
});
// KVM Connect Prompt logic
const SKIP_CONNECT_PROMPT_KEY = 'dezkvm_skip_connect_prompt';

function showKvmConnectPrompt() {
    const prompt = document.getElementById('kvmConnectPrompt');
    if (!prompt) {
        // Fallback if element doesn't exist
        startStream();
        return;
    }
    prompt.style.display = 'flex';
    requestAnimationFrame(() => prompt.classList.add('visible'));
}

function hideKvmConnectPrompt() {
    const prompt = document.getElementById('kvmConnectPrompt');
    if (!prompt) return;
    prompt.classList.remove('visible');
    setTimeout(() => { prompt.style.display = 'none'; }, 260);
}

// Handle "Start Capture" button click
document.getElementById('kvmConnectBtn').addEventListener('click', () => {
    // Save "do not show" preference
    const skipChk = document.getElementById('chkSkipConnectPrompt');
    if (skipChk && skipChk.checked) {
        try { localStorage.setItem(SKIP_CONNECT_PROMPT_KEY, 'true'); } catch (e) {}
    }
    hideKvmConnectPrompt();
    startStream();
});

// Start stream: either show prompt or auto-start
(function initCapture() {
    // Pick up a previously chosen video input / capture mode before the first capture starts
    loadVideoDeviceOverrideFromStorage();
    loadCaptureModeFromStorage();
    let skipPrompt = false;
    try { skipPrompt = localStorage.getItem(SKIP_CONNECT_PROMPT_KEY) === 'true'; } catch (e) {}
    if (skipPrompt) {
        startStream();
    } else {
        showKvmConnectPrompt();
    }
})();

async function onCaptureModeChange() {
    if (captureModeUiSilent) return;
    const modeDropdown = document.getElementById('captureModeDropdown');
    const nextValue = modeDropdown ? modeDropdown.value : getCaptureModeValue();
    const prevValue = getCaptureModeValue();
    if (String(nextValue) === String(prevValue)) return;

    applyCaptureModeValue(nextValue);
    if (typeof saveSettingsToLocalStorage === 'function') {
        saveSettingsToLocalStorage();
    }
    $('body').toast({
        message: '<i class="blue sync icon"></i> ' + I18N.t('settings.display.reapplying')
    });
    await startStream();
    if (typeof updateCapturePropertiesTable === 'function') {
        updateCapturePropertiesTable();
    }
}

navigator.mediaDevices.addEventListener('devicechange', async () => {
    await startStream();

    // The restart replaced the stream the preview may have been borrowing, so rebuild
    // the selector and re-attach the preview while the settings panel is open
    const overlay = document.getElementById('settings-overlay');
    if (overlay && overlay.classList.contains('visible')) {
        await refreshVideoDeviceSelector();
        startVideoDevicePreview(pendingVideoDeviceId);
    }
});

/*
    Test-Pattern (Color-Bar) Detection
    The MS2109 capture card generates a 7-stripe colour-bar test signal when
    no HDMI source is connected.  We sample the centre of each stripe and
    compare against the known colours.  When the pattern is detected the
    global flag `videoCaptureOngoing` is set to false and a black overlay
    with an informational message is shown.
*/
let videoCaptureOngoing = true;

(function () {
    const EXPECTED_COLORS = [
        { r: 255, g: 255, b: 255 }, // #ffffff
        { r: 255, g: 255, b: 0   }, // #ffff00
        { r: 0,   g: 234, b: 255 }, // #00eaff
        { r: 0,   g: 234, b: 0   }, // #00ea00
        { r: 255, g: 32,  b: 255 }, // #ff20ff
        { r: 255, g: 32,  b: 0   }, // #ff2000
        { r: 0,   g: 24,  b: 255 }, // #0018ff
    ];
    const COLOR_TOLERANCE = 45;      // per-channel tolerance
    const CHECK_INTERVAL_MS = 1000;  // check every 1 second

    const video = document.getElementById('video');
    const overlay = document.getElementById('noSignalOverlay');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    function colorMatch(actual, expected) {
        return Math.abs(actual.r - expected.r) <= COLOR_TOLERANCE &&
               Math.abs(actual.g - expected.g) <= COLOR_TOLERANCE &&
               Math.abs(actual.b - expected.b) <= COLOR_TOLERANCE;
    }

    // Find the actual video content boundaries on a given row by scanning
    // inward from each edge until a non-black pixel is found.
    function findContentBounds(rowData, width) {
        const BLACK_THRESHOLD = 30; // pixels darker than this are "black"
        let left = 0;
        let right = width - 1;

        // Scan from the left
        for (let x = 0; x < width; x++) {
            const idx = x * 4;
            if (rowData[idx] > BLACK_THRESHOLD ||
                rowData[idx + 1] > BLACK_THRESHOLD ||
                rowData[idx + 2] > BLACK_THRESHOLD) {
                left = x;
                break;
            }
        }

        // Scan from the right
        for (let x = width - 1; x >= left; x--) {
            const idx = x * 4;
            if (rowData[idx] > BLACK_THRESHOLD ||
                rowData[idx + 1] > BLACK_THRESHOLD ||
                rowData[idx + 2] > BLACK_THRESHOLD) {
                right = x;
                break;
            }
        }

        return { left, right };
    }

    function isTestPattern() {
        if (!video.srcObject || video.videoWidth === 0 || video.videoHeight === 0) {
            return false; // no stream at all – don't treat as test pattern
        }

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const stripeCount = EXPECTED_COLORS.length;

        // Sample multiple rows to be more robust
        const sampleRows = [
            Math.floor(canvas.height * 0.25),
            Math.floor(canvas.height * 0.5),
            Math.floor(canvas.height * 0.75),
        ];

        for (const row of sampleRows) {
            // Get the full row of pixels so we can find the actual content area
            const rowData = ctx.getImageData(0, row, canvas.width, 1).data;
            const bounds = findContentBounds(rowData, canvas.width);
            const contentWidth = bounds.right - bounds.left + 1;

            // Content must be at least 25% of frame width to be meaningful
            if (contentWidth < canvas.width * 0.25) return false;

            const stripeWidth = contentWidth / stripeCount;
            let allMatch = true;
            for (let i = 0; i < stripeCount; i++) {
                const sampleX = Math.floor(bounds.left + stripeWidth * i + stripeWidth / 2);
                const idx = sampleX * 4;
                const actual = { r: rowData[idx], g: rowData[idx + 1], b: rowData[idx + 2] };

                if (!colorMatch(actual, EXPECTED_COLORS[i])) {
                    allMatch = false;
                    break;
                }
            }
            if (!allMatch) return false; // one row failed – not the test pattern
        }

        return true; // all sampled rows matched
    }

    function updateOverlay(showOverlay) {
        if (showOverlay) {
            overlay.style.display = 'flex';
        } else {
            overlay.style.display = 'none';
        }
    }

    setInterval(() => {
        const testPatternDetected = isTestPattern();
        videoCaptureOngoing = !testPatternDetected;
        updateOverlay(testPatternDetected);
    }, CHECK_INTERVAL_MS);
})();


/*
    Settings Overlay
*/

// Show / hide the settings overlay
function toggleSettingsOverlay() {
    const overlay = document.getElementById('settings-overlay');
    if (overlay) {
        overlay.classList.toggle('visible');
        // Update capture properties when opening
        if (overlay.classList.contains('visible')) {
            updateCapturePropertiesTable();
            openVideoDeviceSelector();
        } else {
            closeVideoDeviceSelector();
        }
    }
}

function closeSettingsOverlay() {
    const overlay = document.getElementById('settings-overlay');
    if (overlay) {
        overlay.classList.remove('visible');
        // Release the preview device as soon as the panel is out of sight
        closeVideoDeviceSelector();
    }
}

// Close overlay when clicking outside the panel
document.addEventListener('click', function(e) {
    const overlay = document.getElementById('settings-overlay');
    if (overlay && overlay.classList.contains('visible')) {
        // Only close if the click is directly on the overlay background (not the panel)
        if (e.target === overlay) {
            closeSettingsOverlay();
        }
    }
});

// Toggle fullscreen (used by settings.html / toolbar)
function toggleFullScreen() {
    toggleAppFullscreen();
}

// Update capture properties table in settings
function updateCapturePropertiesTable() {
    const tbody = document.getElementById('capturePropsBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const video = document.getElementById('video');
    const stream = window.currentStream;

    const addRow = (label, value) => {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.textContent = label;
        td1.style.fontWeight = '600';
        const td2 = document.createElement('td');
        td2.textContent = value;
        tr.appendChild(td1);
        tr.appendChild(td2);
        tbody.appendChild(tr);
    };

    if (!stream || stream.getVideoTracks().length === 0) {
        addRow(I18N.t('settings.display.props.status'), I18N.t('settings.display.props.noVideo'));
        return;
    }

    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings();
    const capabilities = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};

    const statusLabel = track.readyState === 'live'
        ? I18N.t('settings.display.props.live')
        : (track.readyState === 'ended' ? I18N.t('settings.display.props.ended') : track.readyState);
    addRow(I18N.t('settings.display.props.status'), statusLabel);
    addRow(I18N.t('settings.display.props.resolution'), (settings.width || '-') + ' × ' + (settings.height || '-'));
    addRow(I18N.t('settings.display.props.fps'), (settings.frameRate ? settings.frameRate + ' fps' : '-'));
    addRow(I18N.t('settings.display.props.device'), track.label || '-');
    if (settings.deviceId) addRow(I18N.t('settings.display.props.deviceId'), settings.deviceId.substring(0, 16) + '…');
    if (settings.groupId) addRow(I18N.t('settings.display.props.groupId'), settings.groupId.substring(0, 16) + '…');
    if (settings.aspectRatio) addRow(I18N.t('settings.display.props.aspectRatio'), settings.aspectRatio.toFixed(4));
    if (capabilities.width) addRow(I18N.t('settings.display.props.maxResolution'), capabilities.width.max + ' × ' + capabilities.height.max);
    if (capabilities.frameRate) addRow(I18N.t('settings.display.props.maxFps'), capabilities.frameRate.max + ' fps');
}

/*
    Video Input Selector & Preview (Settings > Display)

    Changing the dropdown only opens a preview stream. The main KVM view is left
    untouched until the user confirms, so a wrong pick can be backed out of without
    losing the working feed.
*/

// Stream feeding the preview element, null when the preview is idle or is borrowing
// the main stream (see startVideoDevicePreview)
let videoDevicePreviewStream = null;

// 保存当前状态对应的词典 key，切换语言时可原地重译
let videoPreviewStatusKey = '';

function setVideoPreviewStatus(key) {
    videoPreviewStatusKey = key || '';
    const status = document.getElementById('videoDevicePreviewStatus');
    if (status) {
        status.textContent = videoPreviewStatusKey ? I18N.t(videoPreviewStatusKey) : '';
    }
}

// 切换语言后重译「显示」tab 里由 JS 动态渲染的内容（表格、下拉、预览状态）
document.addEventListener('i18n:change', function () {
    try { setVideoPreviewStatus(videoPreviewStatusKey); } catch (e) { /* 未初始化 */ }
    try { if (typeof refreshVideoDeviceSelector === 'function') { refreshVideoDeviceSelector(); } } catch (e) { /* 忽略 */ }
    try { if (typeof updateCapturePropertiesTable === 'function') { updateCapturePropertiesTable(); } } catch (e) { /* 忽略 */ }
    try { if (typeof populateCaptureModeDropdown === 'function') { populateCaptureModeDropdown(); } } catch (e) { /* 忽略 */ }
});

// Show or hide the confirm/cancel row depending on whether a change is pending
function updateVideoDeviceActions() {
    const actions = document.getElementById('videoDeviceActions');
    if (actions) {
        actions.style.display = pendingVideoDeviceId === videoDeviceOverride ? 'none' : '';
    }
}

// Rebuild the device list. Called when the settings overlay opens and whenever
// devices are plugged in or removed.
async function refreshVideoDeviceSelector() {
    const dropdown = document.getElementById('videoDeviceDropdown');
    if (!dropdown) return;

    let devices = [];
    try {
        devices = await window.navigator.mediaDevices.enumerateDevices();
    } catch (e) {
        console.error('Failed to enumerate video devices:', e);
        return;
    }

    const videoInputs = devices.filter(d => d.kind === 'videoinput');
    const detected = autoDetectCaptureDevices(devices);
    const autoLabel = detected.videoDevice
        ? I18N.t('settings.display.autoDetectWith', { name: detected.videoDevice.label || I18N.t('settings.display.deviceUnnamed') })
        : I18N.t('settings.display.autoDetectNone');

    dropdown.innerHTML = '';
    const autoOption = document.createElement('option');
    autoOption.value = VIDEO_DEVICE_AUTO;
    autoOption.textContent = autoLabel;
    dropdown.appendChild(autoOption);

    videoInputs.forEach((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        // Labels are empty until the user has granted camera permission
        option.textContent = device.label || I18N.t('settings.display.deviceFallback', { index: index + 1 });
        dropdown.appendChild(option);
    });

    // Drop a pending selection that has been unplugged in the meantime
    if (pendingVideoDeviceId !== VIDEO_DEVICE_AUTO &&
        !findDeviceById(devices, 'videoinput', pendingVideoDeviceId)) {
        pendingVideoDeviceId = videoDeviceOverride;
    }
    dropdown.value = pendingVideoDeviceId;
    if (!dropdown.value) {
        // The saved override is gone, fall back to auto
        pendingVideoDeviceId = VIDEO_DEVICE_AUTO;
        dropdown.value = VIDEO_DEVICE_AUTO;
    }
    updateVideoDeviceActions();
}

// Resolve a dropdown value to a concrete deviceId ('auto' asks the detector)
async function resolveVideoDeviceId(selection) {
    if (selection !== VIDEO_DEVICE_AUTO) {
        return selection;
    }
    try {
        const devices = await window.navigator.mediaDevices.enumerateDevices();
        const detected = autoDetectCaptureDevices(devices);
        return detected.videoDevice ? detected.videoDevice.deviceId : null;
    } catch (e) {
        return null;
    }
}

async function startVideoDevicePreview(selection) {
    const preview = document.getElementById('videoDevicePreview');
    if (!preview) return;

    stopVideoDevicePreview();

    const deviceId = await resolveVideoDeviceId(selection);
    if (!deviceId) {
        setVideoPreviewStatus('settings.display.preview.noDevice');
        return;
    }

    // When the pick is the device already feeding the main view, borrow that stream
    // instead of opening a second reader - capture cards rarely allow two at once
    const liveTrack = window.currentStream ? window.currentStream.getVideoTracks()[0] : null;
    if (liveTrack && liveTrack.getSettings().deviceId === deviceId) {
        preview.srcObject = window.currentStream;
        setVideoPreviewStatus('settings.display.preview.inUse');
        return;
    }

    setVideoPreviewStatus('settings.display.preview.opening');
    try {
        videoDevicePreviewStream = await window.navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: deviceId } },
        });
        preview.srcObject = videoDevicePreviewStream;
        setVideoPreviewStatus('settings.display.preview.hint');
    } catch (e) {
        console.error('Failed to preview video device:', e);
        setVideoPreviewStatus('settings.display.preview.failed');
    }
}

function stopVideoDevicePreview() {
    const preview = document.getElementById('videoDevicePreview');
    if (preview) {
        preview.srcObject = null;
    }
    // Only tracks we opened ourselves are stopped, never the borrowed main stream
    if (videoDevicePreviewStream) {
        for (const track of videoDevicePreviewStream.getTracks()) {
            track.stop();
        }
        videoDevicePreviewStream = null;
    }
    setVideoPreviewStatus('');
}

// Dropdown onchange handler
function onVideoDeviceSelectionChange() {
    const dropdown = document.getElementById('videoDeviceDropdown');
    if (!dropdown) return;
    pendingVideoDeviceId = dropdown.value;
    updateVideoDeviceActions();
    startVideoDevicePreview(pendingVideoDeviceId);
}

// Apply the previewed device to the main KVM view
async function confirmVideoDeviceSelection() {
    const confirmBtn = document.getElementById('videoDeviceConfirmBtn');
    if (confirmBtn) confirmBtn.classList.add('loading', 'disabled');

    // Free the preview first, the main stream is about to open the same device
    stopVideoDevicePreview();
    setVideoDeviceOverride(pendingVideoDeviceId);
    if (typeof saveSettingsToLocalStorage === 'function') {
        saveSettingsToLocalStorage();
    }

    await startStream();

    if (confirmBtn) confirmBtn.classList.remove('loading', 'disabled');
    updateVideoDeviceActions();
    updateCapturePropertiesTable();
    // Re-attach the preview, which now shows the live KVM stream
    startVideoDevicePreview(pendingVideoDeviceId);

    $('body').toast({
        message: '<i class="check icon"></i> ' + I18N.t(videoDeviceOverride === VIDEO_DEVICE_AUTO
            ? 'settings.display.toast.revertedAuto'
            : 'settings.display.toast.deviceUpdated')
    });
}

// Drop the pending pick and go back to what the KVM view is actually using
function cancelVideoDeviceSelection() {
    pendingVideoDeviceId = videoDeviceOverride;
    const dropdown = document.getElementById('videoDeviceDropdown');
    if (dropdown) dropdown.value = pendingVideoDeviceId;
    updateVideoDeviceActions();
    startVideoDevicePreview(pendingVideoDeviceId);
}

// Called when the settings overlay opens/closes so the preview only runs while visible
async function openVideoDeviceSelector() {
    pendingVideoDeviceId = videoDeviceOverride;
    await refreshVideoDeviceSelector();
    startVideoDevicePreview(pendingVideoDeviceId);
}

function closeVideoDeviceSelector() {
    stopVideoDevicePreview();
    // Forget an unconfirmed pick so the panel reopens in a consistent state
    pendingVideoDeviceId = videoDeviceOverride;
    const dropdown = document.getElementById('videoDeviceDropdown');
    if (dropdown) dropdown.value = pendingVideoDeviceId;
    updateVideoDeviceActions();
}

// Extra audio gain (multiplier) applied to the capture card audio feed.
// Useful for devices whose source audio output is quiet.
var extraGain = 1.0;
function setExtraGain(value) {
    let gain = parseFloat(value);
    if (isNaN(gain)) gain = 1.0;
    gain = Math.max(0, Math.min(3, gain));
    extraGain = gain;
    if (window.kvmGainNode && window.kvmAudioContext) {
        // Ramp smoothly to avoid audible clicks/pops on change
        const now = window.kvmAudioContext.currentTime;
        window.kvmGainNode.gain.setTargetAtTime(extraGain, now, 0.02);
    }
}

// Toggle audio enable/disable
let audioEnabled = true;
function toggleEnableAudio() {
    const chk = document.getElementById('chkSettingsEnableAudio');
    audioEnabled = chk ? chk.checked : true;
    if (window.kvmAudioContext) {
        if (audioEnabled) {
            window.kvmAudioContext.resume();
            $('body').toast({ message: '<i class="volume up icon"></i> ' + I18N.t('settings.audio.toast.on') });
        } else {
            window.kvmAudioContext.suspend();
            $('body').toast({ message: '<i class="volume off icon"></i> ' + I18N.t('settings.audio.toast.off') });
        }
    }
}

// Toggle local cursor visibility / style
let showLocalCursor = true;
let circleCursorEnabled = true;

function applyLocalCursorStyle() {
    const root = document.documentElement;
    const ts = document.getElementById('touchscreen');
    root.classList.toggle('cursor-circle', !!circleCursorEnabled);
    if (ts) {
        ts.classList.toggle('cursor-hidden', !showLocalCursor);
        ts.style.cursor = '';
    }
}

function toggleShowLocalCursor() {
    const chk = document.getElementById('chkSettingsShowLocalCursor');
    showLocalCursor = chk ? chk.checked : true;
    applyLocalCursorStyle();
    $('body').toast({
        message: '<i class="mouse pointer icon"></i> ' + I18N.t(showLocalCursor
            ? 'settings.kbm.toast.cursorOn'
            : 'settings.kbm.toast.cursorOff')
    });
}

function toggleCircleCursor() {
    const chk = document.getElementById('chkSettingsCircleCursor');
    circleCursorEnabled = chk ? chk.checked : true;
    applyLocalCursorStyle();
    $('body').toast({
        message: circleCursorEnabled
            ? '<i class="circle outline icon"></i> ' + I18N.t('settings.kbm.toast.circleOn')
            : '<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.circleOff')
    });
}

function syncWailsTitleBarTheme(dark) {
    try {
        if (window.runtime) {
            if (dark && typeof window.runtime.WindowSetDarkTheme === 'function') {
                window.runtime.WindowSetDarkTheme();
            } else if (!dark && typeof window.runtime.WindowSetLightTheme === 'function') {
                window.runtime.WindowSetLightTheme();
            }
        }
        if (window.go && window.go.main && window.go.main.App) {
            if (dark && typeof window.go.main.App.SetTitleBarDark === 'function') {
                window.go.main.App.SetTitleBarDark();
            } else if (!dark && typeof window.go.main.App.SetTitleBarLight === 'function') {
                window.go.main.App.SetTitleBarLight();
            }
        }
    } catch (e) {
        console.warn('syncWailsTitleBarTheme failed:', e);
    }
}

/* Black-green theme (docs-style dark + teal accent) */
function applyBlackGreenTheme(enabled, persist = true) {
    document.documentElement.classList.toggle('theme-black-green', !!enabled);
    const chk = document.getElementById('chkSettingsBlackGreenTheme');
    if (chk) {
        chk.checked = !!enabled;
        if (window.$ && $('#blackGreenThemeCheckbox').length) {
            $('#blackGreenThemeCheckbox').checkbox(enabled ? 'check' : 'uncheck');
        }
    }
    syncWailsTitleBarTheme(!!enabled);
    if (persist && typeof saveSettingsToLocalStorage === 'function') {
        saveSettingsToLocalStorage();
    }
}

function toggleBlackGreenThemeFromSettings() {
    const chk = document.getElementById('chkSettingsBlackGreenTheme');
    applyBlackGreenTheme(!!(chk && chk.checked), true);
}

// Restore theme ASAP from saved settings (default: black-green on)
(function restoreBlackGreenThemeEarly() {
    try {
        let enabled = true;
        const raw = localStorage.getItem('dezkvm_settings');
        if (raw) {
            const s = JSON.parse(raw);
            if (s && Object.prototype.hasOwnProperty.call(s, 'blackGreenTheme')) {
                enabled = !!s.blackGreenTheme;
            }
        }
        if (enabled) {
            document.documentElement.classList.add('theme-black-green');
        }
        // Defer until Wails runtime is ready
        setTimeout(() => syncWailsTitleBarTheme(enabled), 0);
        setTimeout(() => syncWailsTitleBarTheme(enabled), 300);
    } catch (e) {
        document.documentElement.classList.add('theme-black-green');
        setTimeout(() => syncWailsTitleBarTheme(true), 0);
        setTimeout(() => syncWailsTitleBarTheme(true), 300);
    }
})();

// Apply default circle cursor once the page is ready
applyLocalCursorStyle();

// Toggle invert scrollwheel
function toggleInvertScrollwheel() {
    const chk = document.getElementById('chkSettingsInvertScrollwheel');
    invertScrollEnabled = chk ? chk.checked : false;
    $('body').toast({
        message: invertScrollEnabled
            ? '<i class="exchange icon"></i> ' + I18N.t('settings.kbm.toast.invertOn')
            : '<i class="exchange icon"></i> ' + I18N.t('settings.kbm.toast.invertOff')
    });
}

// Toggle relative mouse mode
function toggleRelativeMouseMode() {
    const chk = document.getElementById('chkSettingsRelativeMouseMode');
    relativeMouseEnabled = chk ? chk.checked : false;
    controller.Config.AbsoluteMode = !relativeMouseEnabled;
    if (relativeMouseEnabled) {
        videoOverlayElement.requestPointerLock();
        $('body').toast({ message: '<i class="arrows alternate icon"></i> ' + I18N.t('settings.kbm.toast.relativeOn') });

        //Also hide the settings overlay to prevent confusion about mouse position when pointer is locked
        closeSettingsOverlay();
    } else {
        if (document.pointerLockElement === videoOverlayElement) {
            document.exitPointerLock();
        }
        $('body').toast({ message: '<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.absoluteOn') });
    }
}

// Toggle CTRL ↔ CMD swap
function toggleCtrlCmdSwap() {
    ctrlCmdSwapEnabled = !ctrlCmdSwapEnabled;
    const btn = document.getElementById('btnCtrlCmdSwap');
    if (btn) {
        if (ctrlCmdSwapEnabled) {
            btn.classList.remove('grey');
            btn.classList.add('green');
        } else {
            btn.classList.remove('green');
            btn.classList.add('grey');
        }
    }
    $('body').toast({
        message: ctrlCmdSwapEnabled
            ? '<i class="exchange icon"></i> ' + I18N.t('settings.kbm.toast.ctrlCmdOn')
            : '<i class="exchange icon"></i> ' + I18N.t('settings.kbm.toast.ctrlCmdOff')
    });
    if (typeof saveSettingsToLocalStorage === 'function') {
        saveSettingsToLocalStorage();
    }
}

// Ask on Paste flag (toggled from settings.html)
let askOnPasteEnabled = false;

// Toggle ask on paste
function toggleAskOnPaste() {
    const chk = document.getElementById('chkSettingsAskOnPaste');
    askOnPasteEnabled = chk ? chk.checked : false;
    $('body').toast({
        message: askOnPasteEnabled
            ? '<i class="clipboard icon"></i> ' + I18N.t('settings.kbm.toast.askPasteOn')
            : '<i class="clipboard icon"></i> ' + I18N.t('settings.kbm.toast.askPasteOff')
    });
}

// Toggle mouse jiggler
function toggleMouseJiggler() {
    const chk = document.getElementById('chkSettingsMouseJiggler');
    const enabled = chk ? chk.checked : false;
    if (typeof window.setMouseJigglerEnabled === 'function') {
        window.setMouseJigglerEnabled(enabled);
    }
    $('body').toast({
        message: enabled
            ? '<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.jigglerOn')
            : '<i class="mouse pointer icon"></i> ' + I18N.t('settings.kbm.toast.jigglerOff')
    });
}

//  Image Sharpening Pipeline 
/*
 * GPU-accelerated Gaussian unsharp-mask sharpening.
 *
 * Algorithm:
 *   1. Each video frame is uploaded to a WebGL texture.
 *   2. A GLSL fragment shader approximates a Gaussian blur with the 3×3
 *      kernel  G = [1 2 1 / 2 4 2 / 1 2 1] / 16  (σ ≈ 0.85 px, separable).
 *   3. The unsharp mask is computed per-pixel entirely on the GPU:
 *        sharpened = clamp( original + strength × (original − G*original), 0, 1 )
 *   4. The result is rendered onto a canvas that overlays the <video> element.
 *      The canvas has pointer-events:none so all mouse/keyboard events pass
 *      through to the touchscreen overlay underneath.
 *
 * When WebGL is unavailable the pipeline falls back to a Canvas-2D separable
 * Gaussian implementation (slower, but functionally identical).
 */
let imageSharpeningEnabled = false;
let _sharpenRafId = null;

/* Helper: compute canvas position matching the actual video content area */
function _getSharpenCanvasRect(video) {
    const rect = video.getBoundingClientRect();
    const resolution = getResolutionFromCurrentStream();
    let aspectRatio = 16 / 9;
    if (resolution && resolution.width && resolution.height) {
        aspectRatio = resolution.width / resolution.height;
    }
    let displayWidth, displayHeight, offsetX, offsetY;
    if (rect.width / rect.height > aspectRatio) {
        displayHeight = rect.height;
        displayWidth  = rect.height * aspectRatio;
        offsetX = rect.left + (rect.width - displayWidth) / 2;
        offsetY = rect.top;
    } else {
        displayWidth  = rect.width;
        displayHeight = rect.width / aspectRatio;
        offsetX = rect.left;
        offsetY = rect.top + (rect.height - displayHeight) / 2;
    }
    return { left: offsetX, top: offsetY, width: displayWidth, height: displayHeight };
}

(function initSharpeningPipeline() {
    const video = document.getElementById('video');
    if (!video) return;

    /* Overlay canvas – sits between <video> and the touchscreen div */
    const canvas = document.createElement('canvas');
    canvas.id = 'sharpenCanvas';
    canvas.style.cssText = 'display:none;position:absolute;pointer-events:none;z-index:1;';
    video.insertAdjacentElement('afterend', canvas);

    /* Try WebGL first (GPU path), fall back to Canvas 2D (CPU path) */
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (gl) {
        _initWebGLSharpener(video, canvas, gl);
    } else {
        _init2DSharpener(video, canvas);
    }
})();

/*  WebGL implementation  */
function _initWebGLSharpener(video, canvas, gl) {
    /* Vertex shader – full-screen clip-space quad */
    const VS = `
        attribute vec2 a_pos;
        varying   vec2 v_uv;
        void main() {
            /* video textures are flipped in WebGL; un-flip Y */
            v_uv        = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
            gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;

    /* Fragment shader – 3×3 Gaussian unsharp mask */
    const FS = `
        precision mediump float;
        uniform sampler2D u_tex;
        uniform vec2      u_px;   /* (1/width, 1/height) */
        uniform float     u_str;  /* sharpening strength  */
        varying vec2 v_uv;
        void main() {
            vec3 c  = texture2D(u_tex, v_uv).rgb;
            vec3 tl = texture2D(u_tex, v_uv + vec2(-u_px.x, -u_px.y)).rgb;
            vec3 t  = texture2D(u_tex, v_uv + vec2( 0.0,    -u_px.y)).rgb;
            vec3 tr = texture2D(u_tex, v_uv + vec2( u_px.x, -u_px.y)).rgb;
            vec3 l  = texture2D(u_tex, v_uv + vec2(-u_px.x,  0.0   )).rgb;
            vec3 r  = texture2D(u_tex, v_uv + vec2( u_px.x,  0.0   )).rgb;
            vec3 bl = texture2D(u_tex, v_uv + vec2(-u_px.x,  u_px.y)).rgb;
            vec3 b  = texture2D(u_tex, v_uv + vec2( 0.0,     u_px.y)).rgb;
            vec3 br = texture2D(u_tex, v_uv + vec2( u_px.x,  u_px.y)).rgb;
            /* Gaussian weights: corner=1, edge=2, centre=4  (sum=16) */
            vec3 blur = (tl + 2.0*t + tr + 2.0*l + 4.0*c + 2.0*r + bl + 2.0*b + br) / 16.0;
            gl_FragColor = vec4(clamp(c + u_str * (c - blur), 0.0, 1.0), 1.0);
        }`;

    function makeShader(type, src) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            console.error('[Sharpen] shader compile:', gl.getShaderInfoLog(s));
            return null;
        }
        return s;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, makeShader(gl.VERTEX_SHADER,   VS));
    gl.attachShader(prog, makeShader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.error('[Sharpen] shader link:', gl.getProgramInfoLog(prog));
        return;
    }

    /* Full-screen triangle strip */
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

    /* Video texture */
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S,     gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T,     gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const aPos = gl.getAttribLocation(prog,  'a_pos');
    const uTex = gl.getUniformLocation(prog, 'u_tex');
    const uPx  = gl.getUniformLocation(prog, 'u_px');
    const uStr = gl.getUniformLocation(prog, 'u_str');

    function positionCanvas() {
        const cr = _getSharpenCanvasRect(video);
        canvas.style.left   = cr.left   + 'px';
        canvas.style.top    = cr.top    + 'px';
        canvas.style.width  = cr.width  + 'px';
        canvas.style.height = cr.height + 'px';
    }

    function renderFrame() {
        if (!imageSharpeningEnabled) return;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) { _sharpenRafId = requestAnimationFrame(renderFrame); return; }

        if (canvas.width !== vw || canvas.height !== vh) {
            canvas.width  = vw;
            canvas.height = vh;
            gl.viewport(0, 0, vw, vh);
        }

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

        gl.useProgram(prog);
        gl.uniform1i(uTex, 0);
        gl.uniform2f(uPx, 1.0 / vw, 1.0 / vh);
        gl.uniform1f(uStr, 1.0);

        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        positionCanvas();
        _sharpenRafId = requestAnimationFrame(renderFrame);
    }

    window.startSharpeningPipeline = function () {
        positionCanvas();
        canvas.style.display = 'block';
        if (_sharpenRafId) cancelAnimationFrame(_sharpenRafId);
        _sharpenRafId = requestAnimationFrame(renderFrame);
    };

    window.stopSharpeningPipeline = function () {
        if (_sharpenRafId) { cancelAnimationFrame(_sharpenRafId); _sharpenRafId = null; }
        canvas.style.display = 'none';
    };

    window.addEventListener('resize', () => { if (imageSharpeningEnabled) positionCanvas(); });
}

/*  Canvas-2D fallback (CPU)  */
function _init2DSharpener(video, canvas) {
    const srcCanvas = document.createElement('canvas');
    const srcCtx    = srcCanvas.getContext('2d', { willReadFrequently: true });
    const outCtx    = canvas.getContext('2d');

    let _tmpBuf  = null;   /* horizontal-pass buffer  */
    let _blurBuf = null;   /* vertical-pass output    */

    function ensureBuffers(len) {
        if (!_tmpBuf || _tmpBuf.length !== len) {
            _tmpBuf  = new Uint8ClampedArray(len);
            _blurBuf = new Uint8ClampedArray(len);
        }
    }

    /*
     * In-place Gaussian unsharp mask.
     * Blur kernel (separable): horizontal [1 2 1]/4 then vertical [1 2 1]/4
     * Combined 2D kernel:  [1 2 1 / 2 4 2 / 1 2 1] / 16  (σ ≈ 0.85 px)
     * Unsharp mask:  sharpened[i] = clamp(orig[i] + strength*(orig[i] − blur[i]))
     */
    function applyUnsharpMask(data, w, h, strength) {
        const len = w * h * 4;
        ensureBuffers(len);
        const tmp  = _tmpBuf;
        const blur = _blurBuf;

        /* Horizontal pass */
        for (let y = 0; y < h; y++) {
            const rowBase = y * w;
            for (let x = 0; x < w; x++) {
                const i  = (rowBase + x) * 4;
                const il = x > 0     ? i - 4 : i;
                const ir = x < w - 1 ? i + 4 : i;
                tmp[i    ] = (data[il    ] + (data[i    ] << 1) + data[ir    ]) >> 2;
                tmp[i + 1] = (data[il + 1] + (data[i + 1] << 1) + data[ir + 1]) >> 2;
                tmp[i + 2] = (data[il + 2] + (data[i + 2] << 1) + data[ir + 2]) >> 2;
                tmp[i + 3] = 255;
            }
        }

        /* Vertical pass */
        for (let y = 0; y < h; y++) {
            const row  =  y          * w;
            const rowT = (y > 0     ? y - 1 : 0    ) * w;
            const rowB = (y < h - 1 ? y + 1 : h - 1) * w;
            for (let x = 0; x < w; x++) {
                const i  = (row  + x) * 4;
                const it = (rowT + x) * 4;
                const ib = (rowB + x) * 4;
                blur[i    ] = (tmp[it    ] + (tmp[i    ] << 1) + tmp[ib    ]) >> 2;
                blur[i + 1] = (tmp[it + 1] + (tmp[i + 1] << 1) + tmp[ib + 1]) >> 2;
                blur[i + 2] = (tmp[it + 2] + (tmp[i + 2] << 1) + tmp[ib + 2]) >> 2;
                blur[i + 3] = 255;
            }
        }

        /* Unsharp mask */
        for (let i = 0; i < len; i += 4) {
            data[i    ] = Math.max(0, Math.min(255, data[i    ] + strength * (data[i    ] - blur[i    ])));
            data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + strength * (data[i + 1] - blur[i + 1])));
            data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + strength * (data[i + 2] - blur[i + 2])));
        }
    }

    function positionCanvas() {
        const cr = _getSharpenCanvasRect(video);
        canvas.style.left   = cr.left   + 'px';
        canvas.style.top    = cr.top    + 'px';
        canvas.style.width  = cr.width  + 'px';
        canvas.style.height = cr.height + 'px';
    }

    function renderFrame() {
        if (!imageSharpeningEnabled) return;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) { _sharpenRafId = requestAnimationFrame(renderFrame); return; }

        if (srcCanvas.width !== vw || srcCanvas.height !== vh) {
            srcCanvas.width = vw; srcCanvas.height = vh;
            canvas.width    = vw; canvas.height    = vh;
        }

        srcCtx.drawImage(video, 0, 0, vw, vh);
        const frame = srcCtx.getImageData(0, 0, vw, vh);
        applyUnsharpMask(frame.data, vw, vh, 1.0);
        outCtx.putImageData(frame, 0, 0);

        positionCanvas();
        _sharpenRafId = requestAnimationFrame(renderFrame);
    }

    window.startSharpeningPipeline = function () {
        positionCanvas();
        canvas.style.display = 'block';
        if (_sharpenRafId) cancelAnimationFrame(_sharpenRafId);
        _sharpenRafId = requestAnimationFrame(renderFrame);
    };

    window.stopSharpeningPipeline = function () {
        if (_sharpenRafId) { cancelAnimationFrame(_sharpenRafId); _sharpenRafId = null; }
        canvas.style.display = 'none';
    };

    window.addEventListener('resize', () => { if (imageSharpeningEnabled) positionCanvas(); });
}

/* Called from settings.html */
function toggleImageSharpening() {
    const chk = document.getElementById('chkSettingsImageSharpening');
    imageSharpeningEnabled = chk ? chk.checked : false;
    if (imageSharpeningEnabled) {
        // Image sharpening and terminal mode are mutually exclusive
        if (typeof kvmTermEnabled !== 'undefined' && kvmTermEnabled) {
            setKvmTermEnabled(false, true);
            $('body').toast({ message: '<i class="terminal icon"></i> Terminal mode disabled (not compatible with image sharpening)' });
        }
        if (typeof window.startSharpeningPipeline === 'function') window.startSharpeningPipeline();
        $('body').toast({ message: '<i class="magic icon"></i> ' + I18N.t('settings.display.toast.sharpeningOn') });
    } else {
        if (typeof window.stopSharpeningPipeline === 'function') window.stopSharpeningPipeline();
        $('body').toast({ message: '<i class="magic icon"></i> ' + I18N.t('settings.display.toast.sharpeningOff') });
    }
}
