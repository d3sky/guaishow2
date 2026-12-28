/*
    onscreen-keyboard.js

    Floating virtual keyboard. Supports dragging, full-width mode, sticky
    modifiers and a "hold" mode that latches up to MAX_HOLD_KEYS regular keys.
*/

(function () {
    'use strict';

    const MAX_HOLD_KEYS = 6;

    let keyboardVisible = false;
    let keyboardFullWidth = false;
    let keyboardDragging = false;
    const keyboardOffset = { x: 0, y: 0 };
    let holdModeEnabled = false;
    const heldKeys = new Map();
    let shiftHeld = false;
    let ctrlHeld = false;
    let altHeld = false;
    let capsLockHeld = false;
    const keyboardPos = { x: 0, y: 0 };
    let listenersBound = false;

    function byId(id) {
        return document.getElementById(id);
    }

    function unwrapElement(value) {
        return (value && value.jquery) ? value[0] : value;
    }

    function toast(options) {
        const $ = window.jQuery || window.$;
        if ($) $('body').toast(options);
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

    function centerKeyboard() {
        const keyboard = byId('uk-onscreen-keyboard');
        if (!keyboard) return;

        const { width, height } = measureOuter(keyboard);
        keyboardPos.x = (window.innerWidth - width) / 2;
        keyboardPos.y = window.innerHeight - height - 20;

        keyboard.style.left = keyboardPos.x + 'px';
        keyboard.style.top = keyboardPos.y + 'px';
        keyboard.style.bottom = 'auto';
    }

    function toggleOnscreenKeyboard() {
        const keyboard = byId('uk-onscreen-keyboard');
        if (!keyboard) return;

        keyboardVisible = !keyboardVisible;
        if (keyboardVisible) {
            keyboard.style.display = 'block';
            if (!keyboardFullWidth) centerKeyboard();
        } else {
            keyboard.style.display = 'none';
            releaseAllModifiers();
        }
    }

    function toggleKeyboardSize() {
        const keyboard = byId('uk-onscreen-keyboard');
        if (!keyboard) return;

        const icon = document.querySelector('#uk-btn-toggle-keyboard-size i');
        keyboardFullWidth = !keyboardFullWidth;

        if (keyboardFullWidth) {
            keyboard.classList.add('fullwidth');
            if (icon) {
                icon.classList.remove('expand', 'arrows', 'alternate');
                icon.classList.add('compress');
            }
            keyboard.style.left = '0';
            keyboard.style.top = 'auto';
            keyboard.style.bottom = '0';
        } else {
            keyboard.classList.remove('fullwidth');
            if (icon) {
                icon.classList.remove('compress');
                icon.classList.add('expand', 'arrows', 'alternate');
            }
            keyboard.style.bottom = 'auto';
            centerKeyboard();
        }
    }

    function handleKeyPress(keyArg) {
        const keyEl = unwrapElement(keyArg);
        if (!keyEl) return;

        const keyCode = parseInt(keyEl.getAttribute('data-key'), 10);
        const isModifier = keyEl.classList.contains('modifier-key');
        const isRightKey = keyEl.classList.contains('key-shift-right') ||
            keyEl.classList.contains('key-ctrl-right') ||
            keyEl.classList.contains('key-alt-right');

        if (isModifier) {
            toggleModifierKey(keyEl, keyCode, isRightKey);
            return;
        }

        if (holdModeEnabled) {
            const keyIdentifier = keyCode + (isRightKey ? '_right' : '_left');

            if (heldKeys.has(keyIdentifier)) {
                const heldData = heldKeys.get(keyIdentifier);
                heldData.el.classList.remove('active', 'held');
                sendVirtualKeyRelease(keyCode, isRightKey);
                heldKeys.delete(keyIdentifier);
            } else {
                if (heldKeys.size >= MAX_HOLD_KEYS) {
                    toast({
                        message: I18N.t('kbd.holdLimit', { count: MAX_HOLD_KEYS }),
                        class: 'warning'
                    });
                    return;
                }
                keyEl.classList.add('active', 'held');
                sendVirtualKeyPress(keyCode, isRightKey);
                heldKeys.set(keyIdentifier, { el: keyEl, isRightKey });
            }
        } else {
            keyEl.classList.add('active');
            sendVirtualKeyPress(keyCode, isRightKey);
        }
    }

    function handleKeyRelease(keyArg) {
        const keyEl = unwrapElement(keyArg);
        if (!keyEl) return;

        const keyCode = parseInt(keyEl.getAttribute('data-key'), 10);
        const isModifier = keyEl.classList.contains('modifier-key');
        const isRightKey = keyEl.classList.contains('key-shift-right') ||
            keyEl.classList.contains('key-ctrl-right') ||
            keyEl.classList.contains('key-alt-right');

        if (!isModifier && !holdModeEnabled) {
            keyEl.classList.remove('active');
            sendVirtualKeyRelease(keyCode, isRightKey);
        }
    }

    function updateModifierState(target, isHeld) {
        let nodes = [];
        if (typeof target === 'string') {
            nodes = document.querySelectorAll(target);
        } else if (target && target.jquery) {
            nodes = target.toArray();
        } else if (target && target.nodeType) {
            nodes = [target];
        } else if (target) {
            nodes = Array.from(target);
        }
        for (const node of nodes) {
            if (!node || !node.classList) continue;
            if (isHeld) node.classList.add('held');
            else node.classList.remove('held');
        }
    }

    function toggleModifierKey(keyArg, keyCode, isRightKey = false) {
        if (keyCode === 16) {
            shiftHeld = !shiftHeld;
            updateModifierState('.key-shift-left, .key-shift-right', shiftHeld);
            if (shiftHeld) sendVirtualKeyPress(16, isRightKey);
            else sendVirtualKeyRelease(16, isRightKey);
        } else if (keyCode === 17) {
            ctrlHeld = !ctrlHeld;
            updateModifierState('.key-ctrl-left, .key-ctrl-right', ctrlHeld);
            if (ctrlHeld) sendVirtualKeyPress(17, isRightKey);
            else sendVirtualKeyRelease(17, isRightKey);
        } else if (keyCode === 18) {
            altHeld = !altHeld;
            updateModifierState('.key-alt-left, .key-alt-right', altHeld);
            if (altHeld) sendVirtualKeyPress(18, isRightKey);
            else sendVirtualKeyRelease(18, isRightKey);
        } else if (keyCode === 20) {
            capsLockHeld = !capsLockHeld;
            updateModifierState('.key-caps', capsLockHeld);
            sendVirtualKeyPress(20, false);
            setTimeout(() => sendVirtualKeyRelease(20, false), 50);
        } else if (keyCode === 91) {
            sendVirtualKeyPress(91, false);
            setTimeout(() => sendVirtualKeyRelease(91, false), 50);
        }
    }

    function releaseAllModifiers() {
        if (shiftHeld) {
            sendVirtualKeyRelease(16, false);
            shiftHeld = false;
            updateModifierState('.key-shift-left, .key-shift-right', false);
        }
        if (ctrlHeld) {
            sendVirtualKeyRelease(17, false);
            ctrlHeld = false;
            updateModifierState('.key-ctrl-left, .key-ctrl-right', false);
        }
        if (altHeld) {
            sendVirtualKeyRelease(18, false);
            altHeld = false;
            updateModifierState('.key-alt-left, .key-alt-right', false);
        }
        if (capsLockHeld) {
            capsLockHeld = false;
            updateModifierState('.key-caps', false);
        }
    }

    function releaseAllHeldKeys() {
        heldKeys.forEach((heldData, keyIdentifier) => {
            const keyCode = parseInt(keyIdentifier.split('_')[0], 10);
            if (heldData.el) heldData.el.classList.remove('active', 'held');
            sendVirtualKeyRelease(keyCode, heldData.isRightKey);
        });
        heldKeys.clear();
    }

    function toggleHoldMode() {
        holdModeEnabled = !holdModeEnabled;
        const button = byId('uk-btn-toggle-hold-mode');

        if (holdModeEnabled) {
            if (button) {
                button.setAttribute('title', I18N.t('kbd.holdTitleOn'));
                button.classList.add('orange');
            }
        } else {
            if (button) {
                button.setAttribute('title', I18N.t('kbd.holdTitleOff'));
                button.classList.remove('orange');
            }
            releaseAllHeldKeys();
        }
    }

    document.addEventListener('i18n:change', function () {
        const button = byId('uk-btn-toggle-hold-mode');
        if (button) {
            button.setAttribute('title', I18N.t(holdModeEnabled ? 'kbd.holdTitleOn' : 'kbd.holdTitleOff'));
        }
    });

    function isModifierKeyCode(keyCode) {
        return keyCode === 16 || keyCode === 17 || keyCode === 18 ||
            keyCode === 91 || keyCode === 92 || keyCode === 93;
    }

    function sendVirtualKeyPress(keyCode, isRightModifier = false) {
        const ctl = (typeof controller !== 'undefined' && controller) ? controller : null;
        if (!ctl) return;

        if (isModifierKeyCode(keyCode)) {
            const code = (typeof swapCtrlCmd === 'function') ? swapCtrlCmd(keyCode) : keyCode;
            const pending = ctl.SetModifierKey(code, isRightModifier);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        } else {
            const pending = ctl.SendKeyboardPress(keyCode);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
    }

    function sendVirtualKeyRelease(keyCode, isRightModifier = false) {
        const ctl = (typeof controller !== 'undefined' && controller) ? controller : null;
        if (!ctl) return;

        if (isModifierKeyCode(keyCode)) {
            const code = (typeof swapCtrlCmd === 'function') ? swapCtrlCmd(keyCode) : keyCode;
            const pending = ctl.UnsetModifierKey(code, isRightModifier);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        } else {
            const pending = ctl.SendKeyboardRelease(keyCode);
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
    }

    function initializeOnscreenKeyboard() {
        if (!byId('uk-onscreen-keyboard')) return;

        centerKeyboard();
        if (listenersBound) return;
        listenersBound = true;

        const dragBar = document.querySelector('.keyboard-drag-bar');
        if (dragBar) {
            dragBar.addEventListener('mousedown', function (e) {
                if (e.target && e.target.closest && e.target.closest('button')) return;
                if (keyboardFullWidth) return;

                keyboardDragging = true;
                keyboardOffset.x = e.clientX - keyboardPos.x;
                keyboardOffset.y = e.clientY - keyboardPos.y;
                e.preventDefault();
            });
        }

        document.addEventListener('mousemove', function (e) {
            if (!keyboardDragging) return;
            const keyboard = byId('uk-onscreen-keyboard');
            if (!keyboard) return;

            const newX = e.clientX - keyboardOffset.x;
            const newY = e.clientY - keyboardOffset.y;
            const { width, height } = measureOuter(keyboard);

            const minX = width / 2;
            const maxX = window.innerWidth - (width / 2);
            const minY = 0;
            const maxY = window.innerHeight - height;

            keyboardPos.x = Math.max(minX, Math.min(newX, maxX));
            keyboardPos.y = Math.max(minY, Math.min(newY, maxY));

            keyboard.style.left = keyboardPos.x + 'px';
            keyboard.style.top = keyboardPos.y + 'px';
            keyboard.style.bottom = 'auto';
        });

        document.addEventListener('mouseup', function () {
            if (keyboardDragging) keyboardDragging = false;
        });

        document.querySelectorAll('.key').forEach(function (keyEl) {
            keyEl.addEventListener('mousedown', function (e) {
                e.preventDefault();
                handleKeyPress(keyEl);
            });
            keyEl.addEventListener('mouseup', function (e) {
                e.preventDefault();
                handleKeyRelease(keyEl);
            });
            keyEl.addEventListener('contextmenu', function (e) {
                e.preventDefault();
                return false;
            });
        });
    }

    function onReady(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn, { once: true });
        } else {
            fn();
        }
    }

    function bindControl(id, handler) {
        const el = byId(id);
        if (el) el.addEventListener('click', handler);
    }

    onReady(function () {
        bindControl('uk-btn-onscreen-keyboard', toggleOnscreenKeyboard);
        bindControl('uk-btn-close-keyboard', toggleOnscreenKeyboard);
        bindControl('uk-btn-toggle-keyboard-size', toggleKeyboardSize);
        bindControl('uk-btn-toggle-hold-mode', toggleHoldMode);
        setTimeout(initializeOnscreenKeyboard, 100);
    });

    Object.assign(window, {
        toggleOnscreenKeyboard,
        initializeOnscreenKeyboard,
        centerKeyboard,
        toggleKeyboardSize,
        handleKeyPress,
        handleKeyRelease,
        toggleModifierKey,
        updateModifierState,
        releaseAllModifiers,
        releaseAllHeldKeys,
        toggleHoldMode,
        isModifierKeyCode,
        sendVirtualKeyPress,
        sendVirtualKeyRelease
    });
})();
