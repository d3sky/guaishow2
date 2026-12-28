/*
    paste-box.js

    Paste panel: lets the user type or paste text locally and have it sent to
    the remote machine as HID keyboard input. Also intercepts local paste events
    to offer a confirmation modal when "Ask on paste" is enabled.
*/

const PASTE_BOX_MAX_CHARS = 1000;
let pasteBoxActive = false;
let pasteCancelled = false;

(function () {
    'use strict';

    const jq = () => window.jQuery || window.$;

    function byId(id) {
        return document.getElementById(id);
    }

    function toast(options) {
        const $ = jq();
        if ($) $('body').toast(options);
    }

    
    const UNSHIFTED_KEYS = new Map([
        [' ', 32], ['-', 189], ['=', 187], ['[', 219], [']', 221],
        ['\\', 220], [';', 186], ["'", 222], [',', 188], ['.', 190],
        ['/', 191], ['`', 192], ['\n', 13], ['\t', 9]
    ]);
    for (let d = 0; d <= 9; d++) {
        UNSHIFTED_KEYS.set(String(d), 48 + d);
    }
    for (let i = 0; i < 26; i++) {
        UNSHIFTED_KEYS.set(String.fromCharCode(97 + i), 65 + i);
    }

    
    const SHIFTED_KEYS = new Map([
        ['!', 49], ['@', 50], ['#', 51], ['$', 52], ['%', 53], ['^', 54],
        ['&', 55], ['*', 56], ['(', 57], [')', 48],
        ['_', 189], ['+', 187], ['{', 219], ['}', 221], ['|', 220],
        [':', 186], ['"', 222], ['<', 188], ['>', 190], ['?', 191], ['~', 192]
    ]);

    function updatePasteBoxCharCounter() {
        const textarea = byId('uk-paste-textarea');
        const counter = byId('uk-paste-char-counter');
        if (!textarea || !counter) return;

        const length = textarea.value.length;
        counter.textContent = `${length} / ${PASTE_BOX_MAX_CHARS}`;

        if (length >= PASTE_BOX_MAX_CHARS) {
            counter.style.color = '#db2828';
        } else if (length >= PASTE_BOX_MAX_CHARS * 0.9) {
            counter.style.color = '#f2711c';
        } else {
            counter.style.color = '#767676';
        }
    }

    function showPasteBox() {
        const box = byId('uk-paste-box');
        const textarea = byId('uk-paste-textarea');
        if (!box || !textarea) {
            console.error('Paste box content not loaded yet');
            return;
        }

        box.style.display = 'flex';
        pasteBoxActive = true;
        setTimeout(() => textarea.focus(), 0);
        updatePasteBoxCharCounter();
    }

    function closePasteBox() {
        const box = byId('uk-paste-box');
        if (box) box.style.display = 'none';
        pasteBoxActive = false;
    }

    function clearPasteBox() {
        const textarea = byId('uk-paste-textarea');
        if (textarea) textarea.value = '';
        updatePasteBoxCharCounter();
    }

    async function sendKeyPress(keycode, needsShift = false) {
        const ctl = (typeof controller !== 'undefined' && controller) ? controller : null;
        if (!ctl) return;

        if (needsShift) await ctl.SetModifierKey(16, false);
        try {
            await ctl.SendKeyboardPress(keycode);
            await ctl.SendKeyboardRelease(keycode);
        } finally {
            if (needsShift) await ctl.UnsetModifierKey(16, false);
        }
    }

    function cancelPasteText() {
        pasteCancelled = true;
        toast({
            message: '<i class="orange exclamation icon"></i> ' + I18N.t('paste.cancelled')
        });
    }

    function restorePasteControls(sendButton, clearButton, cancelButton, textarea, progressBar) {
        if (sendButton) sendButton.style.display = 'inline-block';
        if (clearButton) clearButton.style.display = 'inline-block';
        if (cancelButton) cancelButton.style.display = 'none';
        if (textarea) textarea.disabled = false;
        if (progressBar) progressBar.style.display = 'none';
    }

    async function sendPasteText() {
        const textarea = byId('uk-paste-textarea');
        const text = textarea ? textarea.value : '';
        const progressBar = byId('uk-paste-progress-bar');
        const sendButton = byId('uk-btn-send-paste');
        const clearButton = byId('uk-btn-clear-paste');
        const cancelButton = byId('uk-btn-cancel-paste');

        if (!text) {
            toast({
                message: '<i class="yellow exclamation triangle icon"></i> ' + I18N.t('paste.empty')
            });
            return;
        }

        if (typeof controller === 'undefined' || !controller) {
            toast({
                message: '<i class="red times circle icon"></i> ' + I18N.t('paste.hidNotConnected')
            });
            return;
        }

        const estimatedTimeMs = text.length * 30;
        if (estimatedTimeMs > 10000) {
            const proceed = confirm(I18N.t('paste.etaConfirm', {
                seconds: (estimatedTimeMs / 1000).toFixed(1)
            }));
            if (!proceed) return;
        }

        pasteCancelled = false;
        if (sendButton) sendButton.style.display = 'none';
        if (clearButton) clearButton.style.display = 'none';
        if (cancelButton) cancelButton.style.display = 'inline-block';
        if (textarea) textarea.disabled = true;
        if (progressBar) progressBar.style.display = 'block';
        const $ = jq();
        if ($) $('#uk-paste-progress-bar').progress({ percent: 0 });

        let sentCount = 0;
        let skippedCount = 0;

        try {
            for (let i = 0; i < text.length; i++) {
                if (pasteCancelled) break;

                const char = text[i];
                let handled = true;

                if (char >= 'A' && char <= 'Z') {
                    await sendKeyPress(char.charCodeAt(0), true);
                } else if (char >= 'a' && char <= 'z') {
                    await sendKeyPress(char.toUpperCase().charCodeAt(0), false);
                } else if (SHIFTED_KEYS.has(char)) {
                    await sendKeyPress(SHIFTED_KEYS.get(char), true);
                } else if (UNSHIFTED_KEYS.has(char)) {
                    await sendKeyPress(UNSHIFTED_KEYS.get(char), false);
                } else {
                    handled = false;
                }

                if (handled) sentCount++;
                else skippedCount++;

                const percent = ((i + 1) / text.length) * 100;
                if ($) $('#uk-paste-progress-bar').progress('set percent', percent);

                await new Promise(resolve => setTimeout(resolve, 30));
            }
        } finally {
            restorePasteControls(sendButton, clearButton, cancelButton, textarea, progressBar);
        }

        if (!pasteCancelled) {
            const message = skippedCount > 0
                ? I18N.t('paste.sentSkipped', { count: sentCount, skipped: skippedCount })
                : I18N.t('paste.sent', { count: sentCount });
            toast({ message: `<i class="green check circle icon"></i> ${message}` });
            clearPasteBox();
            closePasteBox();
        }
    }

    function showPasteConfirmationModal(clipboardText) {
        const $ = jq();
        if (!$) return;

        $('#uk-paste-confirm-modal').remove();

        const modalMarkup = `
            <div class="ui small modal" id="uk-paste-confirm-modal">
                <div class="header">
                    <i class="clipboard icon"></i> ${I18N.t('paste.confirmTitle')}
                </div>
                <div class="content">
                    <p>${I18N.t('paste.confirmBody')}</p>
                    <div class="ui message">
                        <p>${I18N.t('paste.confirmCtrlV')}</p>
                        <p>${I18N.t('paste.confirmContent', { count: clipboardText.length })}</p>
                    </div>
                    <small>${I18N.t('paste.confirmHint')}</small>
                </div>
                <div class="actions">
                    <div class="ui cancel button">
                        <i class="times icon"></i> ${I18N.t('common.cancel')}
                    </div>
                    <div class="ui basic button" id="uk-btn-send-ctrl-v">
                        <i class="orange keyboard icon"></i> ${I18N.t('paste.sendCtrlV')}
                    </div>
                    <div class="ui basic button" id="uk-btn-send-clipboard">
                        <i class="blue paper plane icon"></i> ${I18N.t('paste.sendClipboard')}
                    </div>
                </div>
            </div>
        `;

        const $modal = $(modalMarkup);
        $('body').append($modal);

        $modal.modal({
            closable: true,
            onHidden: function () {
                $modal.remove();
            }
        }).modal('show');

        $modal.find('#uk-btn-send-ctrl-v').on('click', async function () {
            $modal.modal('hide');
            await sendCtrlVToRemote();
        });

        $modal.find('#uk-btn-send-clipboard').on('click', async function () {
            $modal.modal('hide');
            await sendPasteText();
        });
    }

    async function sendCtrlVToRemote(showToast = true) {
        if (typeof controller === 'undefined' || !controller) {
            toast({
                message: '<i class="red times circle icon"></i> ' + I18N.t('paste.hidNotConnected'),
                class: 'error'
            });
            return;
        }

        const ctl = controller;
        
        const modifierKeyCode = (typeof swapCtrlCmd === 'function') ? swapCtrlCmd(17) : 17;
        const label = modifierKeyCode === 91 ? 'CMD+V' : 'Ctrl+V';
        let modifierApplied = false;

        try {
            await ctl.SetModifierKey(modifierKeyCode, false);
            modifierApplied = true;
            await new Promise(resolve => setTimeout(resolve, 50));

            await ctl.SendKeyboardPress(86);
            await new Promise(resolve => setTimeout(resolve, 50));

            await ctl.SendKeyboardRelease(86);
            await new Promise(resolve => setTimeout(resolve, 50));

            await ctl.UnsetModifierKey(modifierKeyCode, false);
            modifierApplied = false;

            if (showToast) {
                toast({
                    message: `<i class="green check circle icon"></i> ${I18N.t('paste.sentCtrlV', { label })}`
                });
            }

            closePasteBox();
        } catch (err) {
            if (modifierApplied) {
                try { await ctl.UnsetModifierKey(modifierKeyCode, false); } catch (_) {}
            }
            console.error(`Error sending ${label}:`, err);
            toast({
                message: `<i class="red exclamation icon"></i> ${I18N.t('paste.failedCtrlV', { label })}`
            });
        }
    }

    
    
    function bindClick(id, handler) {
        const el = byId(id);
        if (el) el.addEventListener('click', handler);
    }

    bindClick('uk-btn-close-paste', closePasteBox);
    bindClick('uk-btn-clear-paste', clearPasteBox);
    bindClick('uk-btn-send-paste', sendPasteText);
    bindClick('uk-btn-cancel-paste', cancelPasteText);
    bindClick('uk-show-paste-box', showPasteBox);

    const pasteTextarea = byId('uk-paste-textarea');
    if (pasteTextarea) {
        pasteTextarea.addEventListener('input', updatePasteBoxCharCounter);
    }

    window.addEventListener('paste', async (e) => {
        if (!askOnPasteEnabled || pasteBoxActive) {
            if (!askOnPasteEnabled) {
                await sendCtrlVToRemote(false);
            }
            return;
        }

        e.preventDefault();
        e.stopPropagation();

        try {
            const clipboardText = e.clipboardData.getData('text');
            if (!clipboardText) {
                await sendCtrlVToRemote();
                return;
            }

            const textToUse = clipboardText.substring(0, PASTE_BOX_MAX_CHARS);
            const textarea = byId('uk-paste-textarea');
            if (textarea) textarea.value = textToUse;
            updatePasteBoxCharCounter();
            showPasteConfirmationModal(textToUse);
        } catch (err) {
            console.error('Error intercepting paste:', err);
            toast({
                message: '<i class="red exclamation icon"></i> ' + I18N.t('paste.clipboardUnreadable'),
                class: 'error'
            });
        }
    });

    Object.assign(window, {
        updatePasteBoxCharCounter,
        showPasteBox,
        closePasteBox,
        clearPasteBox,
        sendKeyPress,
        cancelPasteText,
        sendPasteText,
        showPasteConfirmationModal,
        sendCtrlVToRemote
    });
})();
