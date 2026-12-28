/*
    quick-access.js

    Quick-access panel with one-click remote hotkeys for Windows, macOS and
    Linux, including the Linux Magic SysRq commands.
*/

(function () {
    'use strict';

    let quickAccessVisible = false;
    let quickAccessDragging = false;
    const quickAccessOffset = { x: 0, y: 0 };
    const quickAccessPos = { x: 0, y: 0 };
    let initialized = false;

    
    const KEY = Object.freeze({
        CTRL: 17,
        SHIFT: 16,
        ALT: 18,
        WIN: 91,
        CMD: 91,
        DEL: 46,
        ENTER: 13,
        ESC: 27,
        TAB: 9,
        SPACE: 32,
        PRINTSCREEN: 44,
        SYSRQ: 44,
        LEFT: 37,
        RIGHT: 39,
        F1: 112,
        F2: 113,
        F3: 114,
        F4: 115,
        F5: 116,
        F6: 117,
        A: 65,
        B: 66,
        C: 67,
        D: 68,
        E: 69,
        F: 70,
        H: 72,
        I: 73,
        K: 75,
        L: 76,
        M: 77,
        O: 79,
        P: 80,
        Q: 81,
        R: 82,
        S: 83,
        T: 84,
        U: 85,
        V: 86,
        W: 87,
        X: 88,
        Y: 89,
        Z: 90,
        OPTION: 18,
        KEY_3: 51,
        KEY_4: 52
    });

    const MODIFIER_KEYCODES = [KEY.CTRL, KEY.SHIFT, KEY.ALT, KEY.WIN];

    
    const CONFIRMATIONS = {
        'sysrq-reisub': {
            title: 'Emergency Reboot (REISUB)?',
            message: 'This terminates and then kills all processes, syncs disks, remounts filesystems read-only and reboots the target machine. The full sequence takes about 12 seconds.'
        },
        'sysrq-f': {
            title: 'Run the OOM Killer?',
            message: 'This makes the kernel kill the process it considers the best candidate to free memory, usually the one using the most memory.'
        },
        'sysrq-k': {
            title: 'Kill Console Tasks?',
            message: 'This kills all processes on the current virtual console of the target machine, including any login session on it.'
        },
        'sysrq-b': {
            title: 'Reboot Immediately?',
            message: 'This reboots the target machine immediately, without syncing or unmounting filesystems. Unsaved data will be lost.'
        },
        'sysrq-o': {
            title: 'Power Off Immediately?',
            message: 'This powers off the target machine immediately, without syncing or unmounting filesystems. Unsaved data will be lost.'
        }
    };

    const REISUB_STEPS = [
        { key: KEY.R, label: 'R: Keyboard out of raw mode', delay: 1000 },
        { key: KEY.E, label: 'E: Terminate all processes', delay: 3000 },
        { key: KEY.I, label: 'I: Kill all processes', delay: 2000 },
        { key: KEY.S, label: 'S: Sync disks', delay: 3000 },
        { key: KEY.U, label: 'U: Remount read-only', delay: 3000 },
        { key: KEY.B, label: 'B: Reboot', delay: 0 }
    ];

    const COMBOS = {
        
        'ctrl-alt-del': [KEY.CTRL, KEY.ALT, KEY.DEL],
        'win-shift-s': [KEY.WIN, KEY.SHIFT, KEY.S],
        'win-l': [KEY.WIN, KEY.L],
        'win-d': [KEY.WIN, KEY.D],
        'win-e': [KEY.WIN, KEY.E],
        'win-r': [KEY.WIN, KEY.R],
        'ctrl-shift-esc': [KEY.CTRL, KEY.SHIFT, KEY.ESC],
        'alt-f4': [KEY.ALT, KEY.F4],

        
        'printscreen': [KEY.PRINTSCREEN],
        'alt-printscreen': [KEY.ALT, KEY.PRINTSCREEN],
        'mac-cmd-shift-3': [KEY.CMD, KEY.SHIFT, KEY.KEY_3],
        'mac-cmd-shift-4': [KEY.CMD, KEY.SHIFT, KEY.KEY_4],

        
        'cmd-z': [KEY.CMD, KEY.Z],
        'cmd-x': [KEY.CMD, KEY.X],
        'cmd-c': [KEY.CMD, KEY.C],
        'cmd-v': [KEY.CMD, KEY.V],
        'cmd-a': [KEY.CMD, KEY.A],
        'cmd-s': [KEY.CMD, KEY.S],
        'cmd-f': [KEY.CMD, KEY.F],
        'cmd-w': [KEY.CMD, KEY.W],
        'cmd-q': [KEY.CMD, KEY.Q],
        'cmd-space': [KEY.CMD, KEY.SPACE],
        'cmd-tab': [KEY.CMD, KEY.TAB],
        'cmd-option-esc': [KEY.CMD, KEY.OPTION, KEY.ESC],
        'cmd-h': [KEY.CMD, KEY.H],
        'cmd-m': [KEY.CMD, KEY.M],
        'cmd-option-d': [KEY.CMD, KEY.OPTION, KEY.D],

        
        'alt-tab': [KEY.ALT, KEY.TAB],
        'f2': [KEY.F2],
        'ctrl-c': [KEY.CTRL, KEY.C],
        'ctrl-v': [KEY.CTRL, KEY.V],
        'ctrl-z': [KEY.CTRL, KEY.Z],
        'ctrl-y': [KEY.CTRL, KEY.Y],
        'ctrl-a': [KEY.CTRL, KEY.A],
        'ctrl-f': [KEY.CTRL, KEY.F],
        'ctrl-s': [KEY.CTRL, KEY.S],
        'ctrl-p': [KEY.CTRL, KEY.P],
        'f5': [KEY.F5],
        'ctrl-w': [KEY.CTRL, KEY.W],

        
        'ctrl-alt-t': [KEY.CTRL, KEY.ALT, KEY.T],
        'super-l': [KEY.WIN, KEY.L],

        
        'ctrl-alt-f1': [KEY.CTRL, KEY.ALT, KEY.F1],
        'ctrl-alt-f2': [KEY.CTRL, KEY.ALT, KEY.F2],
        'ctrl-alt-f3': [KEY.CTRL, KEY.ALT, KEY.F3],
        'ctrl-alt-f4': [KEY.CTRL, KEY.ALT, KEY.F4],
        'ctrl-alt-f5': [KEY.CTRL, KEY.ALT, KEY.F5],
        'ctrl-alt-f6': [KEY.CTRL, KEY.ALT, KEY.F6],
        'alt-left': [KEY.ALT, KEY.LEFT],
        'alt-right': [KEY.ALT, KEY.RIGHT],

        
        'sysrq-f': [KEY.ALT, KEY.SYSRQ, KEY.F],
        'sysrq-s': [KEY.ALT, KEY.SYSRQ, KEY.S],
        'sysrq-u': [KEY.ALT, KEY.SYSRQ, KEY.U],
        'sysrq-k': [KEY.ALT, KEY.SYSRQ, KEY.K],
        'sysrq-b': [KEY.ALT, KEY.SYSRQ, KEY.B],
        'sysrq-o': [KEY.ALT, KEY.SYSRQ, KEY.O]
    };

    function byId(id) {
        return document.getElementById(id);
    }

    function toast(options) {
        const $ = window.jQuery || window.$;
        if ($) $('body').toast(options);
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function getController() {
        try {
            return (typeof controller !== 'undefined' && controller) ? controller : null;
        } catch (_) {
            return null;
        }
    }

    function hasOpenSerialPort() {
        try {
            return !!(serialPort && serialWriter);
        } catch (_) {
            return false;
        }
    }

    
    function measureOuter(el) {
        if (!el) return { width: 0, height: 0 };
        if (el.offsetWidth || el.offsetHeight) {
            return { width: el.offsetWidth, height: el.offsetHeight };
        }
        const previousDisplay = el.style.display;
        const previousVisibility = el.style.visibility;
        el.style.visibility = 'hidden';
        el.style.display = 'block';
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        el.style.display = previousDisplay;
        el.style.visibility = previousVisibility;
        return { width, height };
    }

    function centerQuickAccess() {
        const panel = byId('uk-quick-access');
        if (!panel) return;

        const { width, height } = measureOuter(panel);
        quickAccessPos.x = window.innerWidth - width;
        quickAccessPos.y = window.innerHeight - height;

        panel.style.left = quickAccessPos.x + 'px';
        panel.style.top = quickAccessPos.y + 'px';
        panel.style.bottom = 'auto';
    }

    function toggleQuickAccess() {
        const panel = byId('uk-quick-access');
        if (!panel) return;

        quickAccessVisible = !quickAccessVisible;
        if (quickAccessVisible) {
            panel.style.display = 'block';
            centerQuickAccess();
        } else {
            panel.style.display = 'none';
        }
    }

    function initializeQuickAccess() {
        const panel = byId('uk-quick-access');
        if (!panel) return;

        centerQuickAccess();
        if (initialized) return;
        initialized = true;

        const dragBar = document.querySelector('.quick-access-drag-bar');
        if (dragBar) {
            dragBar.addEventListener('mousedown', function (e) {
                if (e.target && e.target.closest && e.target.closest('button')) return;

                quickAccessDragging = true;
                quickAccessOffset.x = e.clientX - quickAccessPos.x;
                quickAccessOffset.y = e.clientY - quickAccessPos.y;
                e.preventDefault();
            });
        }

        document.addEventListener('mousemove', function (e) {
            if (!quickAccessDragging) return;
            const el = byId('uk-quick-access');
            if (!el) return;

            const newX = e.clientX - quickAccessOffset.x;
            const newY = e.clientY - quickAccessOffset.y;
            const { width, height } = measureOuter(el);
            const maxX = window.innerWidth - width;
            const maxY = window.innerHeight - height;

            quickAccessPos.x = Math.max(0, Math.min(newX, maxX));
            quickAccessPos.y = Math.max(0, Math.min(newY, maxY));

            el.style.left = quickAccessPos.x + 'px';
            el.style.top = quickAccessPos.y + 'px';
            el.style.bottom = 'auto';
        });

        document.addEventListener('mouseup', function () {
            if (quickAccessDragging) quickAccessDragging = false;
        });

        const closeButton = byId('uk-close-quick-access');
        if (closeButton) {
            closeButton.addEventListener('click', function () {
                toggleQuickAccess();
            });
        }

        document.querySelectorAll('.hotkey-btn').forEach(function (button) {
            button.addEventListener('click', function (e) {
                e.preventDefault();
                const action = button.getAttribute('data-action');
                executeHotkey(action);

                button.style.opacity = '0.6';
                setTimeout(function () {
                    button.style.opacity = '1';
                }, 200);
            });
        });
    }

    async function sendKeyCombination(keycodes) {
        const ctl = getController();
        if (!ctl) throw new Error('HID controller is not available');

        for (const keycode of keycodes) {
            if (MODIFIER_KEYCODES.includes(keycode)) {
                await ctl.SetModifierKey(keycode, false);
            } else {
                await ctl.SendKeyboardPress(keycode);
            }
            await sleep(10);
        }

        for (let i = keycodes.length - 1; i >= 0; i--) {
            const keycode = keycodes[i];
            if (MODIFIER_KEYCODES.includes(keycode)) {
                await ctl.UnsetModifierKey(keycode, false);
            } else {
                await ctl.SendKeyboardRelease(keycode);
            }
            await sleep(10);
        }
    }

    async function sendSysRqReisub() {
        const button = document.querySelector('.hotkey-btn[data-action="sysrq-reisub"]');
        if (button) button.disabled = true;

        try {
            for (const step of REISUB_STEPS) {
                await sendKeyCombination([KEY.ALT, KEY.SYSRQ, step.key]);
                toast({
                    message: '<i class="life ring icon"></i> SysRq ' + step.label,
                    displayTime: Math.max(step.delay, 1000)
                });
                await sleep(step.delay);
            }
        } finally {
            if (button) button.disabled = false;
        }
    }

    function confirmHotkey(confirmation) {
        return new Promise(function (resolve) {
            const $ = window.jQuery || window.$;
            if (!$) {
                resolve(false);
                return;
            }

            let approved = false;
            $('#uk-hotkey-confirm-modal').remove();

            const $modal = $(`
                <div class="ui small modal" id="uk-hotkey-confirm-modal">
                    <div class="header">
                        <i class="orange exclamation triangle icon"></i> ${confirmation.title}
                    </div>
                    <div class="content">
                        <p>${confirmation.message}</p>
                    </div>
                    <div class="actions">
                        <div class="ui cancel button">
                            <i class="times icon"></i> Cancel
                        </div>
                        <div class="ui red ok button">
                            <i class="check icon"></i> Send
                        </div>
                    </div>
                </div>
            `);

            $('body').append($modal);
            $modal.modal({
                closable: true,
                onApprove: function () {
                    approved = true;
                },
                onHidden: function () {
                    $modal.remove();
                    resolve(approved);
                }
            }).modal('show');
        });
    }

    async function executeHotkey(action) {
        const ctl = getController();
        if (!ctl) {
            toast({
                message: '<i class="warning icon"></i> ' + I18N.t('quick.notConnected'),
                class: 'warning'
            });
            return;
        }

        if (!hasOpenSerialPort()) {
            toast({
                message: '<i class="red circle times icon"></i> ' + I18N.t('quick.hidNotConnected')
            });
            return;
        }

        if (CONFIRMATIONS[action] && !(await confirmHotkey(CONFIRMATIONS[action]))) {
            return;
        }

        try {
            if (action === 'sysrq-reisub') {
                await sendSysRqReisub();
            } else {
                const combination = COMBOS[action];
                if (!combination) {
                    console.warn('Unknown hotkey action:', action);
                    return;
                }
                await sendKeyCombination(combination);
            }

            toast({
                message: '<i class="green circle check icon"></i> ' + I18N.t('quick.sent'),
                displayTime: 1000
            });
        } catch (error) {
            console.error('Error executing hotkey:', error);
            toast({
                message: '<i class="exclamation icon"></i> ' + I18N.t('quick.sendFailed'),
                class: 'error'
            });
        }
    }

    function onReady(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn, { once: true });
        } else {
            fn();
        }
    }

    onReady(function () {
        setTimeout(initializeQuickAccess, 100);
    });

    Object.assign(window, {
        toggleQuickAccess,
        initializeQuickAccess,
        centerQuickAccess,
        executeHotkey,
        sendKeyCombination,
        sendSysRqReisub,
        confirmHotkey,
        sleep
    });
})();
