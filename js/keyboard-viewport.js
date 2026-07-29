(function () {
  "use strict";
  if (window.ShiguangKeyboardViewport) return;

  const selector = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]):not([type="button"]):not([type="submit"]),textarea,select,[contenteditable="true"]';
  const SETTINGS_KEY = "shiguang-keyboard-fallback-v1";
  const state = {
    baseline: 0,
    height: 0,
    offset: 0,
    effectiveHeight: 0,
    open: false,
    active: null,
    source: "none",
    virtualHeight: 0,
    fallbackReady: false,
    fallbackDismissed: false,
    reportedForActive: false,
    fallbackTimer: 0,
    raf: 0,
    controller: new AbortController(),
    lastDetail: "",
    settings: { enabled: true, percent: 42 }
  };
  const signal = state.controller.signal;

  function safeParse(value, fallback) {
    try {
      const parsed = JSON.parse(value || "");
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function loadSettings() {
    const saved = safeParse(localStorage.getItem(SETTINGS_KEY), {});
    state.settings.enabled = saved.enabled !== false;
    state.settings.percent = Math.max(30, Math.min(60, Number(saved.percent) || 42));
    return { ...state.settings };
  }

  function saveSettings(next = {}) {
    state.settings = {
      enabled: next.enabled !== undefined ? Boolean(next.enabled) : state.settings.enabled,
      percent: Math.max(30, Math.min(60, Number(next.percent) || state.settings.percent || 42))
    };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (_) {}
    update();
    return { ...state.settings };
  }

  function viewport() {
    const vv = window.visualViewport;
    return vv
      ? { height: vv.height, width: vv.width, top: vv.offsetTop, left: vv.offsetLeft, scale: vv.scale || 1 }
      : { height: window.innerHeight, width: window.innerWidth, top: 0, left: 0, scale: 1 };
  }

  function layoutHeight() {
    return Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0);
  }

  function isTouchWebView() {
    return /Android|Mobile/i.test(navigator.userAgent || "")
      || Boolean(window.Android || window.WebCat || window.AppInventor)
      || window.matchMedia?.("(pointer: coarse)")?.matches;
  }

  function resetBaseline() {
    const vv = viewport();
    state.baseline = Math.max(layoutHeight(), Math.round(vv.height + vv.top));
    state.effectiveHeight = Math.round(vv.height);
  }

  function caretRect(target) {
    if (target?.isContentEditable) {
      const selection = window.getSelection();
      if (selection?.rangeCount) {
        const range = selection.getRangeAt(0).cloneRange();
        if (target.contains(range.commonAncestorContainer)) {
          range.collapse(false);
          const rects = range.getClientRects();
          const rect = rects[rects.length - 1] || range.getBoundingClientRect();
          if (rect?.height || rect?.width) return rect;
        }
      }
    }
    return target?.getBoundingClientRect?.() || null;
  }

  function nearestScroller(target) {
    let node = target?.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 3) return node;
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function keepVisible(target = state.active, smooth = false) {
    if (!target || !document.contains(target)) return;
    const vv = viewport();
    const rect = caretRect(target);
    if (!rect) return;
    const inChat = Boolean(target.closest?.(".ai-chat-root"));
    const topPadding = inChat ? 72 : 82;
    const bottomPadding = inChat ? 18 : 104;
    const visibleHeight = state.open ? state.effectiveHeight : vv.height;
    const topLimit = vv.top + topPadding;
    const bottomLimit = vv.top + visibleHeight - bottomPadding;
    let delta = 0;
    if (rect.bottom > bottomLimit) delta = rect.bottom - bottomLimit + 10;
    else if (rect.top < topLimit) delta = rect.top - topLimit - 10;
    if (Math.abs(delta) < 2) return;
    const scroller = nearestScroller(target);
    if ([document.scrollingElement, document.documentElement, document.body].includes(scroller)) {
      window.scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
    } else {
      scroller.scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
    }
  }

  function apply() {
    state.raf = 0;
    const vv = viewport();
    const layout = layoutHeight();
    if (!state.baseline) resetBaseline();
    const focused = Boolean(state.active && document.contains(state.active));
    const rawDrop = Math.max(0, Math.round(state.baseline - vv.height - vv.top));
    const virtualHeight = Math.max(0, Math.round(state.virtualHeight || navigator.virtualKeyboard?.boundingRect?.height || 0));
    const reportedHeight = Math.max(rawDrop, virtualHeight);
    if (focused && reportedHeight > 80) state.reportedForActive = true;
    const fallback = Boolean(
      focused
      && state.fallbackReady
      && !state.fallbackDismissed
      && !state.reportedForActive
      && state.settings.enabled
      && isTouchWebView()
      && reportedHeight < 80
    );
    const fallbackHeight = Math.max(220, Math.min(Math.round(state.baseline * .65), Math.round(state.baseline * state.settings.percent / 100)));
    const opened = fallback || (reportedHeight > 80 && (focused || reportedHeight > 180));
    const inChat = Boolean(state.active?.closest?.(".ai-chat-root"));
    const layoutAlreadyResized = layout < state.baseline - 70 && Math.abs(layout - vv.height) < 12;

    if (fallback) {
      state.height = fallbackHeight;
      state.effectiveHeight = Math.max(180, state.baseline - fallbackHeight - vv.top);
      state.offset = inChat ? 0 : fallbackHeight;
      state.source = "fallback";
    } else if (virtualHeight > 80 && rawDrop < 80) {
      state.height = virtualHeight;
      state.effectiveHeight = Math.max(180, state.baseline - virtualHeight - vv.top);
      state.offset = inChat ? 0 : virtualHeight;
      state.source = "virtual-keyboard";
    } else {
      state.height = opened ? reportedHeight : 0;
      state.effectiveHeight = Math.round(vv.height);
      state.offset = opened && !layoutAlreadyResized ? reportedHeight : 0;
      state.source = opened ? "visual-viewport" : "none";
    }
    state.open = opened;

    if (!opened && !focused) {
      const candidate = Math.round(vv.height + vv.top);
      if (candidate > state.baseline - 40) state.baseline = Math.max(layout, candidate);
    }

    const root = document.documentElement;
    root.style.setProperty("--keyboard-height", `${state.height}px`);
    root.style.setProperty("--keyboard-offset", `${state.offset}px`);
    root.style.setProperty("--visual-viewport-height", `${state.effectiveHeight}px`);
    root.style.setProperty("--visual-viewport-width", `${Math.round(vv.width)}px`);
    root.style.setProperty("--visual-viewport-top", `${Math.round(vv.top)}px`);
    root.style.setProperty("--visual-viewport-left", `${Math.round(vv.left)}px`);
    document.body.classList.toggle("keyboard-open", opened);
    document.body.classList.toggle("keyboard-fallback", state.source === "fallback");
    document.body.dataset.keyboardOpen = opened ? "true" : "false";
    document.body.dataset.keyboardSource = state.source;

    const detail = {
      open: opened,
      height: state.height,
      offset: state.offset,
      viewport: { ...vv, height: state.effectiveHeight },
      layoutAlreadyResized,
      source: state.source
    };
    const fingerprint = JSON.stringify([opened, state.height, state.offset, state.effectiveHeight, Math.round(vv.top), state.source]);
    if (fingerprint !== state.lastDetail) {
      state.lastDetail = fingerprint;
      window.dispatchEvent(new CustomEvent("shiguang:keyboard-change", { detail }));
    }
    if (opened && focused) requestAnimationFrame(() => keepVisible(state.active, false));
  }

  function update() {
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(apply);
  }

  function prepareFallback(target) {
    window.clearTimeout(state.fallbackTimer);
    state.fallbackReady = false;
    state.fallbackTimer = window.setTimeout(() => {
      if (state.active !== target) return;
      if (state.fallbackDismissed || state.reportedForActive) return;
      state.fallbackReady = true;
      update();
      window.setTimeout(() => keepVisible(target, false), 40);
    }, 460);
  }

  function dismissKeyboard() {
    state.fallbackDismissed = true;
    state.fallbackReady = false;
    state.virtualHeight = 0;
    window.clearTimeout(state.fallbackTimer);
    try { state.active?.blur?.(); } catch (_) {}
    state.active = null;
    update();
    return true;
  }

  function handleViewportResize() {
    /*
     * 部分 AppMint/WebCat 在弹出和收起键盘时只发送 resize，
     * 却始终报告同一个高度。兜底模式已经开启后再收到 resize，
     * 视作系统返回键收起键盘，避免焦点残留导致聊天只剩半屏。
     */
    if (state.source === "fallback") {
      state.fallbackDismissed = true;
      state.fallbackReady = false;
    }
    update();
  }

  function bind() {
    loadSettings();
    resetBaseline();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", handleViewportResize, { passive: true, signal });
    vv?.addEventListener("scroll", update, { passive: true, signal });
    const virtualKeyboard = navigator.virtualKeyboard;
    virtualKeyboard?.addEventListener?.("geometrychange", event => {
      state.virtualHeight = Math.max(0, Math.round(event.target?.boundingRect?.height || virtualKeyboard.boundingRect?.height || 0));
      update();
    }, { passive: true, signal });
    window.addEventListener("resize", handleViewportResize, { passive: true, signal });
    window.addEventListener("pageshow", update, { passive: true, signal });
    window.addEventListener("orientationchange", () => {
      state.baseline = 0;
      state.fallbackReady = false;
      window.setTimeout(() => { resetBaseline(); update(); }, 220);
    }, { passive: true, signal });

    document.addEventListener("focusin", event => {
      const target = event.target.closest?.(selector);
      if (!target) return;
      state.active = target;
      state.fallbackDismissed = false;
      state.reportedForActive = false;
      prepareFallback(target);
      window.setTimeout(update, 30);
      window.setTimeout(() => keepVisible(target, false), 120);
      window.setTimeout(() => keepVisible(target, false), 560);
    }, { signal });
    document.addEventListener("focusout", event => {
      if (event.target !== state.active) return;
      window.setTimeout(() => {
        if (!document.activeElement?.matches?.(selector)) {
          state.active = null;
          state.fallbackReady = false;
          state.fallbackDismissed = false;
          state.reportedForActive = false;
          window.clearTimeout(state.fallbackTimer);
        }
        update();
      }, 100);
    }, { signal });
    document.addEventListener("input", event => {
      const target = event.target.closest?.(selector);
      if (target && (target === state.active || target.isContentEditable)) {
        if (state.fallbackDismissed) {
          state.fallbackDismissed = false;
          state.reportedForActive = false;
          prepareFallback(target);
        }
        requestAnimationFrame(() => keepVisible(target, false));
      }
    }, { signal });
    document.addEventListener("pointerdown", event => {
      const target = event.target.closest?.(selector);
      if (!target || target !== state.active || !state.fallbackDismissed) return;
      state.fallbackDismissed = false;
      state.reportedForActive = false;
      prepareFallback(target);
    }, { passive: true, signal });
    document.addEventListener("selectionchange", () => {
      if (state.open && state.active?.isContentEditable) requestAnimationFrame(() => keepVisible(state.active, false));
    }, { signal });
    window.addEventListener("pagehide", destroy, { once: true });
    apply();
  }

  function destroy() {
    if (state.raf) cancelAnimationFrame(state.raf);
    window.clearTimeout(state.fallbackTimer);
    state.controller.abort();
    document.body.classList.remove("keyboard-open", "keyboard-fallback");
    const root = document.documentElement;
    root.style.setProperty("--keyboard-height", "0px");
    root.style.setProperty("--keyboard-offset", "0px");
  }

  window.ShiguangKeyboardViewport = Object.freeze({
    init: bind,
    update,
    keepVisible,
    getSettings: () => ({ ...state.settings }),
    saveSettings,
    isOpen: () => state.open,
    getInset: () => state.height,
    getOffset: () => state.offset,
    getSource: () => state.source,
    dismiss: dismissKeyboard,
    destroy
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind, { once: true });
  else bind();
})();
