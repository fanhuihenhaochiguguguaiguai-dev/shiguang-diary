(function () {
  "use strict";
  if (window.ShiguangImmersiveMode) return;

  const immersiveViews = new Set(["reader", "write"]);
  let requestedByApp = false;

  function currentView() {
    return document.body?.dataset?.activeView
      || document.querySelector(".view.active")?.id
      || "home";
  }

  function updateViewport() {
    const viewport = window.visualViewport;
    const width = Math.round(viewport?.width || window.innerWidth || document.documentElement.clientWidth);
    const height = Math.round(viewport?.height || window.innerHeight || document.documentElement.clientHeight);
    const top = Math.round(viewport?.offsetTop || 0);
    const left = Math.round(viewport?.offsetLeft || 0);
    const root = document.documentElement;
    root.style.setProperty("--immersive-width", `${width}px`);
    root.style.setProperty("--immersive-height", `${height}px`);
    root.style.setProperty("--immersive-top", `${top}px`);
    root.style.setProperty("--immersive-left", `${left}px`);
  }

  async function requestNativeFullscreen() {
    if (!immersiveViews.has(currentView()) || document.fullscreenElement || document.webkitFullscreenElement) return false;
    const root = document.documentElement;
    const request = root.requestFullscreen
      || root.webkitRequestFullscreen
      || root.msRequestFullscreen;
    if (!request) return false;
    if (navigator.userActivation && !navigator.userActivation.isActive) return false;
    try {
      await request.call(root, { navigationUI: "hide" });
      requestedByApp = true;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function leaveNativeFullscreen() {
    if (!requestedByApp || (!document.fullscreenElement && !document.webkitFullscreenElement)) return false;
    const exit = document.exitFullscreen
      || document.webkitExitFullscreen
      || document.msExitFullscreen;
    if (!exit) return false;
    try {
      await exit.call(document);
      requestedByApp = false;
      return true;
    } catch (_) {
      return false;
    }
  }

  function sync(view = currentView()) {
    const enabled = immersiveViews.has(view);
    document.body.classList.toggle("immersive-view", enabled);
    document.documentElement.classList.toggle("immersive-view", enabled);
    updateViewport();
    if (!enabled) void leaveNativeFullscreen();
    return enabled;
  }

  function onEntryGesture(event) {
    const target = event.target?.closest?.(
      '[data-view="write"],#eventNode001,#eventNode002,#eventNode011,#eventNode012,#eventNode013,#reader,.diary'
    );
    if (!target) return;
    window.setTimeout(() => {
      sync();
      void requestNativeFullscreen();
    }, 0);
  }

  function init() {
    updateViewport();
    sync();
    window.visualViewport?.addEventListener("resize", updateViewport, { passive: true });
    window.visualViewport?.addEventListener("scroll", updateViewport, { passive: true });
    window.addEventListener("resize", updateViewport, { passive: true });
    window.addEventListener("orientationchange", () => window.setTimeout(updateViewport, 120), { passive: true });
    window.addEventListener("shiguang:view-change", event => {
      const view = event.detail?.view || currentView();
      sync(view);
      if (immersiveViews.has(view)) void requestNativeFullscreen();
    });
    document.addEventListener("pointerup", onEntryGesture, { passive: true });
    document.addEventListener("fullscreenchange", () => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) requestedByApp = false;
      updateViewport();
    });
    document.addEventListener("webkitfullscreenchange", () => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) requestedByApp = false;
      updateViewport();
    });
  }

  window.ShiguangImmersiveMode = Object.freeze({
    init,
    sync,
    updateViewport,
    enter: requestNativeFullscreen,
    leave: leaveNativeFullscreen
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
