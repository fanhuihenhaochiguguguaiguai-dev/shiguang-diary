(function () {
  "use strict";

  const MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
  const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  function updateTodayCard() {
    const now = new Date();
    const day = document.getElementById("mooTodayDay");
    const month = document.getElementById("mooTodayMonth");
    const week = document.getElementById("mooTodayWeek");
    if (day) day.textContent = String(now.getDate()).padStart(2, "0");
    if (month) month.textContent = MONTHS[now.getMonth()];
    if (week) week.textContent = WEEKDAYS[now.getDay()];
  }

  function syncActiveView() {
    const active = document.querySelector(".view.active")?.id || "home";
    document.body.dataset.activeView = active;
  }

  function bindQuickWrite() {
    document.getElementById("mooTodayWrite")?.addEventListener("click", () => {
      document.getElementById("eventNode001")?.click();
    });
  }

  function bindPressFeedback() {
    document.addEventListener("pointerdown", event => {
      const target = event.target.closest("button, .diary-main, summary");
      if (!target) return;
      target.classList.add("moo-pressed");
    }, { passive: true });
    const clear = () => document.querySelectorAll(".moo-pressed").forEach(node => node.classList.remove("moo-pressed"));
    document.addEventListener("pointerup", clear, { passive: true });
    document.addEventListener("pointercancel", clear, { passive: true });
  }

  function observeView() {
    const main = document.querySelector("main");
    if (!main) return;
    const observer = new MutationObserver(syncActiveView);
    observer.observe(main, { subtree: true, attributes: true, attributeFilter: ["class"] });
    syncActiveView();
  }

  document.addEventListener("DOMContentLoaded", () => {
    updateTodayCard();
    bindQuickWrite();
    bindPressFeedback();
    observeView();
  });
})();
