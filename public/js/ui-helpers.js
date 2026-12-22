// Safe DOM construction, accessible popover="manual" toasts, and native <dialog> modal helpers.
// Follows modern-web-guidance: zero unescaped innerHTML, native <dialog> showModal() with closedby fallback,
// and ariaNotify() / aria-live toast announcements.

/**
 * Safely constructs a DOM element without innerHTML.
 */
export function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'textContent') node.textContent = String(v);
        else if (k === 'dataset' && typeof v === 'object') {
            for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
        } else if (k.startsWith('on') && typeof v === 'function') {
            node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (v === true) {
            node.setAttribute(k, '');
        } else {
            node.setAttribute(k, String(v));
        }
    }
    for (const child of children.flat()) {
        if (child === undefined || child === null || child === false) continue;
        node.appendChild(typeof child === 'string' || typeof child === 'number'
            ? document.createTextNode(String(child))
            : child);
    }
    return node;
}

export function clearEl(node) {
    if (node) node.replaceChildren();
}

// --- Native <dialog> progressive light-dismiss fallback (for browsers without closedby) ---
const wiredDialogs = new WeakSet();

export function wireDialog(dialog) {
    if (!dialog || wiredDialogs.has(dialog)) return;
    wiredDialogs.add(dialog);

    // Always reset returnValue after handling close so stale values never leak on Esc
    dialog.addEventListener('close', () => {
        queueMicrotask(() => {
            if (!dialog.open) dialog.returnValue = '';
        });
    });

    if (!('closedBy' in HTMLDialogElement.prototype) && dialog.getAttribute('closedby') === 'any') {
        const outside = (e) => {
            const r = dialog.getBoundingClientRect();
            return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
        dialog.addEventListener('pointerup', (e) => {
            if (pressedOutside && outside(e) && dialog.open) dialog.close('');
        });
    }
}

export function openModal(dialog) {
    if (!dialog) return;
    wireDialog(dialog);
    if (!dialog.open) {
        dialog.showModal();
    }
}

export function closeModal(dialog, value = '') {
    if (dialog && dialog.open) {
        dialog.close(value);
    }
}

/**
 * Reusable consequence-focused native confirmation dialog (never asks "Are you sure?").
 */
export function confirmAction({ title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
    const dialog = document.getElementById('confirm-dialog');
    if (!dialog) return Promise.resolve(false);
    wireDialog(dialog);

    const titleEl = document.getElementById('confirm-dialog-title');
    const bodyEl = document.getElementById('confirm-dialog-body');
    const cancelBtn = document.getElementById('confirm-dialog-cancel');
    const okBtn = document.getElementById('confirm-dialog-ok');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.textContent = body;
    if (cancelBtn) cancelBtn.textContent = cancelLabel;
    if (okBtn) {
        okBtn.textContent = confirmLabel;
        okBtn.className = danger ? 'btn btn-danger-solid' : 'btn btn-primary';
    }

    return new Promise((resolve) => {
        const onClose = () => {
            dialog.removeEventListener('close', onClose);
            const accepted = dialog.returnValue === 'confirm';
            dialog.returnValue = '';
            resolve(accepted);
        };
        dialog.addEventListener('close', onClose);
        dialog.showModal();
        cancelBtn?.focus();
    });
}

// --- Accessible Popover="manual" Toast Notifications ---

function announceScreenReader(text) {
    if (typeof document.ariaNotify === 'function') {
        try {
            document.ariaNotify(text);
            return;
        } catch {
            // Fall through to live region
        }
    }
    const live = document.getElementById('sr-live-region');
    if (live) {
        live.textContent = '';
        requestAnimationFrame(() => { live.textContent = text; });
    }
}

export function showToast(message, type = 'info', durationMs = 3600) {
    const region = document.getElementById('toast-region');
    if (!region) return;

    // Suppress toasts while a modal dialog is open so they aren't hidden behind inert backdrop
    if (document.querySelector('dialog[open]:modal')) {
        announceScreenReader(message);
        return;
    }

    const toastId = `toast-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const closeBtn = el('button', {
        type: 'button',
        className: 'toast-close',
        'aria-label': 'Dismiss notification',
        textContent: '×',
    });

    const toast = el('div', {
        id: toastId,
        className: `toast-item toast-${type}`,
    },
        el('span', { className: 'toast-text', textContent: message }),
        closeBtn
    );

    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
    if (supportsPopover) {
        toast.setAttribute('popover', 'manual');
    }

    let timer = null;
    const dismiss = () => {
        if (timer) clearTimeout(timer);
        if (supportsPopover) {
            try { toast.hidePopover(); } catch { /* ignore */ }
        }
        toast.remove();
    };

    closeBtn.addEventListener('click', dismiss);

    // Pause auto-dismiss while keyboard focus is inside toast
    toast.addEventListener('focusin', () => { if (timer) clearTimeout(timer); });
    toast.addEventListener('focusout', () => {
        if (durationMs > 0) timer = setTimeout(dismiss, 2200);
    });

    // Keep at most 3 stacked toasts
    while (region.children.length >= 3) {
        region.firstElementChild?.remove();
    }
    region.appendChild(toast);

    if (supportsPopover) {
        try { toast.showPopover(); } catch { /* fallback to regular block inside fixed region */ }
    }

    announceScreenReader(message);

    if (durationMs > 0) {
        timer = setTimeout(dismiss, durationMs);
    }
}

export function formatTimeClock(msRemaining) {
    if (msRemaining == null || msRemaining < 0) return '0:00';
    const totalSec = Math.ceil(msRemaining / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
}
