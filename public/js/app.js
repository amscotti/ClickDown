// ClickDown App - Global HTMX, theme, modal, toast, and delegated UI handlers
if (typeof htmx !== 'undefined') {
  htmx.config.allowEval = false;
  htmx.config.allowScriptTags = false;
  // No CSS transition classes depend on settle delay, and a 20ms delay lets
  // HTMX's deferred [autofocus] focus-steal race with fast typing into the next field.
  htmx.config.defaultSettleDelay = 0;
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const moon = document.querySelector('.theme-icon-moon');
  const sun = document.querySelector('.theme-icon-sun');
  if (moon) moon.style.display = theme === 'dark' ? 'none' : 'block';
  if (sun) sun.style.display = theme === 'dark' ? 'block' : 'none';
  const toggle = document.getElementById('theme-toggle');
  if (toggle) toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
}

const initialTheme = (() => {
  const saved = localStorage.getItem('theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
})();
applyTheme(initialTheme);

// Toast notifications. Rendered with plain DOM (not Alpine) so they can be
// placed inside an open <dialog> — modal dialogs live in the browser "top
// layer", which paints above any z-index, so a body-level toast container is
// invisible while a dialog is open.
function dismissToast(toast) {
  if (!toast || toast.dataset.dismissed) return;
  toast.dataset.dismissed = '1';
  toast.classList.add('toast-hide');
  setTimeout(() => {
    const parent = toast.parentElement;
    toast.remove();
    if (parent?.classList.contains('dialog-toast-stack') && parent.childElementCount === 0) {
      parent.remove();
    }
  }, 250);
}

window.showToast = ({ message, type = 'info', duration = 5000 } = {}) => {
  if (!message) return;
  const dialog = document.querySelector('dialog[open]');
  let host = document.querySelector('.toast-container');
  if (dialog) {
    let stack = dialog.querySelector('.dialog-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'dialog-toast-stack';
      dialog.appendChild(stack);
    }
    host = stack;
  }
  if (!host) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-dismiss';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';
  close.addEventListener('click', () => dismissToast(toast));

  toast.append(text, close);
  host.appendChild(toast);
  setTimeout(() => dismissToast(toast), duration);
};

window.addEventListener('show-toast', (event) => {
  window.showToast(event.detail || {});
});

// Close a task modal, flushing any pending inline-edit saves first.
// Closing via X / Close / Esc can happen while a field still has unsaved edits
// (e.g. the user never tabbed away). Detect dirty fields, PATCH them, wait for
// those requests to finish, then remove the dialog — removing early aborts HTMX.
window.closeTaskModal = (dialog) => {
  if (!dialog || dialog.dataset.closing === '1') return;
  dialog.dataset.closing = '1';

  function isDirty(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return el.value !== el.defaultValue;
    }
    if (el instanceof HTMLSelectElement) {
      const initial = [...el.options].findIndex((o) => o.defaultSelected);
      return el.selectedIndex !== (initial < 0 ? 0 : initial);
    }
    return false;
  }

  // Track in-flight blur-triggered PATCHes separately from un-triggered dirty fields
  // so clicking Close doesn't fire a duplicate PATCH that races with or aborts the first.
  const patchEls = typeof htmx !== 'undefined' ? [...dialog.querySelectorAll('[hx-patch]')] : [];
  const inFlight = patchEls.filter((el) => el.classList.contains('htmx-request'));
  const dirtyToTrigger = patchEls.filter(
    (el) => !el.classList.contains('htmx-request') && isDirty(el)
  );

  if (inFlight.length === 0 && dirtyToTrigger.length === 0) {
    dialog.remove();
    return;
  }

  const targetSet = new Set([...inFlight, ...dirtyToTrigger]);
  let pending = inFlight.length;
  let started = inFlight.length > 0;
  let finished = false;
  let hardTimeout = 0;
  let idleTimeout = 0;

  const finish = (close = true) => {
    if (finished) return;
    finished = true;
    document.removeEventListener('htmx:beforeRequest', onBefore);
    document.removeEventListener('htmx:afterRequest', onAfter);
    document.removeEventListener('htmx:sendError', onAfter);
    clearTimeout(hardTimeout);
    clearTimeout(idleTimeout);
    if (close && dialog.isConnected) dialog.remove();
    if (!close) delete dialog.dataset.closing;
  };

  const onBefore = (event) => {
    if (event.defaultPrevented) return;
    if (!targetSet.has(event.detail?.elt)) return;
    pending += 1;
    started = true;
  };
  const onAfter = (event) => {
    if (!targetSet.has(event.detail?.elt)) return;
    pending = Math.max(0, pending - 1);
    if (event.type === 'htmx:sendError' || event.detail?.successful === false) {
      finish(false);
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: { type: 'error', message: 'Could not save changes. The dialog was kept open.' },
        })
      );
      return;
    }
    if (started && pending === 0) finish(true);
  };

  document.addEventListener('htmx:beforeRequest', onBefore);
  document.addEventListener('htmx:afterRequest', onAfter);
  document.addEventListener('htmx:sendError', onAfter);

  for (const el of dirtyToTrigger) {
    htmx.trigger(el, 'change');
  }

  // If HTMX decided not to issue a request, close shortly after.
  idleTimeout = setTimeout(() => {
    if (!started) finish();
  }, 150);

  // Absolute safety net so the modal never sticks open.
  hardTimeout = setTimeout(() => finish(false), 4000);
};

// Skip redundant inline-edit PATCHes before queuing when a browser blur fires native
// `change` for an input/textarea whose value already matches its saved defaultValue.
document.addEventListener('htmx:confirm', (event) => {
  const elt = event.detail?.elt;
  if (
    elt instanceof Element &&
    elt.hasAttribute('hx-patch') &&
    elt.getAttribute('hx-trigger') === 'change' &&
    ((elt instanceof HTMLInputElement && elt.type !== 'checkbox' && elt.type !== 'radio') ||
      elt instanceof HTMLTextAreaElement) &&
    elt.value === elt.defaultValue
  ) {
    event.preventDefault();
  }
});

// Listen for toast events and sync inline-edit baseline values from HTMX
document.addEventListener('htmx:afterRequest', (event) => {
  const elt = event.detail?.elt;
  const status = event.detail?.xhr?.status ?? 0;
  if (
    event.detail?.successful &&
    status >= 200 &&
    status < 400 &&
    elt instanceof Element &&
    elt.hasAttribute('hx-patch')
  ) {
    if (elt instanceof HTMLInputElement || elt instanceof HTMLTextAreaElement) {
      elt.defaultValue = elt.value;
    } else if (elt instanceof HTMLSelectElement) {
      for (const opt of elt.options) {
        opt.defaultSelected = opt.selected;
      }
    }
  }

  // Reset modal sub-forms (comment, label, attachment) after a successful HTMX submission.
  if (
    event.detail?.successful &&
    status >= 200 &&
    status < 300 &&
    elt instanceof HTMLFormElement &&
    elt.hasAttribute('data-reset-on-success')
  ) {
    elt.reset();
  }

  // Check for HX-Trigger header (JSON format)
  const triggerHeader = event.detail.xhr.getResponseHeader('HX-Trigger');
  if (triggerHeader) {
    try {
      const data = JSON.parse(triggerHeader);
      if (data.toast) {
        // Dispatch toast event for Alpine to handle
        window.dispatchEvent(
          new CustomEvent('show-toast', {
            detail: {
              message: data.toast.message || 'Operation completed',
              type: data.toast.type || 'info',
            },
          })
        );
      }
    } catch {
      // Ignore JSON parse errors
    }
  }

  // Also check for HX-Trigger header with simple format
  const simpleTrigger = event.detail.xhr.getResponseHeader('HX-Trigger');
  if (simpleTrigger && !simpleTrigger.includes('{')) {
    // Simple string format: "success:Task created" or "error:Something went wrong"
    const [type, message] = simpleTrigger.split(':');
    if (type && message && ['success', 'error', 'info'].includes(type)) {
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: { type, message },
        })
      );
    }
  }
});

// Enable HTMX to swap elements on 400 Bad Request (and explicit X-Swap-Error 403s).
document.addEventListener('htmx:beforeOnLoad', (event) => {
  const xhr = event.detail.xhr;
  if (
    xhr.status === 400 ||
    (xhr.status === 403 && xhr.getResponseHeader('X-Swap-Error') === 'true')
  ) {
    event.detail.shouldSwap = true;
    event.detail.isError = false;
  }
});

// Surface network/server failures (offline, restart, 5xx) — otherwise every
// HTMX action appears to silently do nothing and columns hang on "Loading…".
document.addEventListener('htmx:sendError', () => {
  window.showToast({
    type: 'error',
    message: 'Connection lost — check that the ClickDown server is running and try again.',
  });
});
document.addEventListener('htmx:timeout', () => {
  window.showToast({ type: 'error', message: 'The request timed out. Please try again.' });
});
document.addEventListener('htmx:responseError', (event) => {
  const status = event.detail?.xhr?.status;
  window.showToast({
    type: 'error',
    message:
      status === 429
        ? 'Too many requests — slow down and try again.'
        : 'The request failed. Please try again.',
  });
});

// Focus management for modals.
// Tracks the element that had focus before a modal opened, auto-focuses the
// first input inside new modals, traps Tab within the dialog, and restores
// focus when the modal closes.
let previouslyFocused = null;
let previouslyFocusedTaskId = null;

// Progressive enhancement: format ISO timestamps in the viewer's local timezone.
function formatLocalTimes(root = document) {
  const els = root.querySelectorAll?.('time[data-local-time]') ?? [];
  for (const el of els) {
    const dt = el.getAttribute('datetime');
    if (!dt) continue;
    const date = new Date(dt);
    if (Number.isNaN(date.getTime())) continue;
    const mode = el.getAttribute('data-local-time');
    if (mode === 'date') {
      el.textContent = date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } else if (mode === 'datetime') {
      el.textContent = date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    }
  }
}

document.addEventListener('DOMContentLoaded', () => formatLocalTimes(document));

// Auto-focus first input, initialize Alpine, and format local timestamps on HTMX swaps.
document.addEventListener('htmx:afterSwap', (event) => {
  formatLocalTimes(event.detail.target);
  if (window.Alpine && typeof window.Alpine.initTree === 'function') {
    window.Alpine.initTree(event.detail.target);
  }
  const dialog =
    event.detail.target.querySelector?.('dialog') || event.detail.target.closest?.('dialog');
  if (dialog) {
    if (!previouslyFocused) {
      previouslyFocused = document.activeElement;
      const card = document.activeElement?.closest?.('[data-task-id]');
      previouslyFocusedTaskId = card instanceof HTMLElement ? card.dataset.taskId || null : null;
    }
    if (typeof htmx !== 'undefined') htmx.process(dialog);
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    // showModal() automatically focuses the header Close button if it's first in DOM order;
    // move focus to the first actual form field or primary control instead.
    const active = document.activeElement;
    const closeFocused =
      active instanceof HTMLElement &&
      (active.getAttribute('aria-label') === 'Close' || active.hasAttribute('data-modal-close'));
    if (!dialog.contains(active) || closeFocused) {
      const auto =
        dialog.querySelector('[autofocus]') ||
        dialog.querySelector(
          'input:not([type="hidden"]):not([type="file"]), select, textarea, button:not([aria-label="Close"])'
        );
      if (auto instanceof HTMLElement) auto.focus();
    }
  }
});

// Single observer for dialog removals. Handles both:
// 1. Restoring focus to the element focused before a modal opened (survives card re-renders).
// 2. Flushing a remote board refresh that was queued while a dialog was open
//    (board pages set body.dataset.boardRefreshPending; see board-refresh).
const dialogObserver = new MutationObserver(() => {
  if (document.querySelector('dialog[open]')) return;
  if (previouslyFocused || previouslyFocusedTaskId) {
    if (
      previouslyFocused &&
      previouslyFocused.isConnected &&
      previouslyFocused instanceof HTMLElement
    ) {
      previouslyFocused.focus();
    } else if (previouslyFocusedTaskId) {
      const replacement = document.querySelector(
        `.task-card[data-task-id="${previouslyFocusedTaskId}"]`
      );
      if (replacement instanceof HTMLElement) replacement.focus();
    }
    previouslyFocused = null;
    previouslyFocusedTaskId = null;
  }
  if (document.body.dataset.boardRefreshPending) {
    delete document.body.dataset.boardRefreshPending;
    if (typeof window.reloadBoardPreservingFilters === 'function') {
      window.reloadBoardPreservingFilters();
    }
  }
});
dialogObserver.observe(document.body, { childList: true, subtree: true });

// Tab trap inside open dialogs (only visible, enabled, non-hidden elements).
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const dialog = document.querySelector('dialog[open]');
  if (!dialog) return;
  const focusable = Array.from(
    dialog.querySelectorAll(
      'button:not(:disabled), [href], input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el instanceof HTMLElement && el.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

// Flash toast: read a toast stashed in a cookie by a redirecting action
// (HX-Redirect unloads the page before an HX-Trigger toast could show), then
// fire it once Alpine has wired up the toast listener, and clear the cookie.
(() => {
  let handled = false;
  function fireFlashToast() {
    if (handled) return;
    const match = document.cookie.match(/(?:^|;\s*)flashtoast=([^;]+)/);
    if (!match) return;
    handled = true;
    // Clear the cookie so the toast doesn't replay on refresh.
    // biome-ignore lint/suspicious/noDocumentCookie: intentional one-shot flash cookie clear
    document.cookie = 'flashtoast=; Path=/; SameSite=Lax; Max-Age=0';
    try {
      const data = JSON.parse(decodeURIComponent(match[1]));
      window.dispatchEvent(
        new CustomEvent('show-toast', {
          detail: { message: data.message || 'Done', type: data.type || 'info' },
        })
      );
    } catch {
      // ignore malformed flash payload
    }
  }
  document.addEventListener('alpine:initialized', fireFlashToast);
  // Fallback in case the event already fired before the listener attached.
  window.addEventListener('load', () => setTimeout(fireFlashToast, 0));
})();

// Keyboard shortcuts (board pages): / focuses search, n opens "add task",
// Esc closes any open modal. Ignored while typing in form fields.
document.addEventListener('keydown', (event) => {
  const target = event.target;
  const tag = (target?.tagName ?? '').toLowerCase();
  const typing =
    tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);
  const hasModifier = event.metaKey || event.ctrlKey || event.altKey;

  // Enter saves #taskTitleInput; Enter/Space activates dashboard task links
  if (
    event.key === 'Enter' &&
    target instanceof HTMLInputElement &&
    target.id === 'taskTitleInput'
  ) {
    event.preventDefault();
    if (typeof htmx !== 'undefined') htmx.trigger(target, 'change');
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && target instanceof HTMLElement) {
    const navItem = target.closest('.dashboard-task-item[data-href]');
    if (navItem instanceof HTMLElement && target === navItem && navItem.dataset.href) {
      event.preventDefault();
      window.location.assign(navItem.dataset.href);
      return;
    }
  }

  // Esc closes any open dialog, regardless of focus
  if (event.key === 'Escape') {
    const openDialog = document.querySelector('dialog[open]');
    if (openDialog) {
      closeTaskModal(openDialog);
      event.preventDefault();
    }
    return;
  }

  if (typing || hasModifier) return;
  if (document.querySelector('dialog[open]')) return;

  if (event.key === '/') {
    const search = document.querySelector('.board-search');
    if (search) {
      event.preventDefault();
      search.focus();
    }
  } else if (event.key === 'n' || event.key === 'N') {
    const addTaskBtn = document.querySelector('.kanban-column .column-footer button');
    if (addTaskBtn) {
      event.preventDefault();
      addTaskBtn.click();
    }
  } else if (event.key === '?') {
    const shortcutsBtn = document.getElementById('shortcuts-help-btn');
    if (shortcutsBtn) {
      event.preventDefault();
      shortcutsBtn.click();
    }
  }
});

function copyToClipboard(btn, text, promptLabel) {
  const markCopied = () => {
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => {
      btn.textContent = orig;
    }, 2000);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(markCopied)
      .catch(() => promptLabel && window.prompt(promptLabel, text));
  } else if (promptLabel) {
    window.prompt(promptLabel, text);
  }
}

document.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  if (target.closest('#theme-toggle')) {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', next);
    applyTheme(next);
    return;
  }

  const closeBtn = target.closest('[data-modal-close]');
  if (closeBtn instanceof HTMLElement) {
    const dialog = closeBtn.closest('dialog');
    if (!dialog) return;
    if (closeBtn.dataset.modalClose === 'flush') window.closeTaskModal(dialog);
    else {
      dialog.close?.();
      dialog.remove();
    }
    return;
  }

  if (target.closest('[data-action="history-back"]')) {
    window.history.back();
    return;
  }

  if (target.closest('[data-action="clear-due-date"]')) {
    const input = document.getElementById('taskDueDateInput');
    if (input instanceof HTMLInputElement && input.value !== '') {
      input.value = '';
      if (typeof htmx !== 'undefined') htmx.trigger(input, 'change');
    }
    return;
  }

  if (target.closest('#shortcuts-help-btn')) {
    const dlg = document.getElementById('shortcuts-dialog');
    if (dlg instanceof HTMLDialogElement && !dlg.open) dlg.showModal();
    return;
  }

  const selectInput = target.closest('[data-select-on-click]');
  if (selectInput instanceof HTMLInputElement) {
    selectInput.select();
    return;
  }

  const copyBtn = target.closest('[data-copy-target], [data-copy-path]');
  if (copyBtn instanceof HTMLElement) {
    const path = copyBtn.dataset.copyPath;
    const targetSel = copyBtn.dataset.copyTarget;
    const el = targetSel ? document.querySelector(targetSel) : null;
    const text = path
      ? window.location.origin + path
      : el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value
        : el?.textContent || copyBtn.dataset.copyFallback || '';
    copyToClipboard(copyBtn, text, copyBtn.dataset.copyPrompt);
    return;
  }

  const taskCardLink = target.closest('.dashboard-task-item[data-href]');
  if (
    taskCardLink instanceof HTMLElement &&
    !target.closest('a, button') &&
    taskCardLink.dataset.href
  ) {
    window.location.assign(taskCardLink.dataset.href);
  }
});

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.hasAttribute('data-submit-on-change')) {
    target.form?.requestSubmit();
  }
  if (target instanceof HTMLSelectElement && target.hasAttribute('data-navigate-on-change')) {
    if (target.value) window.location.assign(target.value);
  }
});

document.addEventListener('input', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.dataset.colorOutput) {
    const out = target.closest('.color-picker')?.querySelector(target.dataset.colorOutput);
    if (out) out.textContent = target.value;
  }
});
