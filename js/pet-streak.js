(function () {
  "use strict";
  if (window.PetStreak) return;

  const KEY = "shiguang-pet-fire-growth-v1";
  const CAPS = Object.freeze({ login: 1, diary: 2, ai: 6, friend: 12 });
  const XP = Object.freeze({ login: 2, diary: 20, ai: 4, friend: 3 });
  const state = { data: null, root: null };

  const dateKey = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  function safeParse(value, fallback) {
    try {
      const result = JSON.parse(value || "");
      return result && typeof result === "object" ? result : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function load() {
    const raw = safeParse(localStorage.getItem(KEY), {});
    state.data = {
      xp: Math.max(0, Number(raw.xp) || 0),
      activeDays: Array.isArray(raw.activeDays) ? raw.activeDays.filter(item => /^\d{4}-\d{2}-\d{2}$/.test(item)).slice(-180) : [],
      daily: raw.daily && typeof raw.daily === "object" ? raw.daily : {}
    };
    return state.data;
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state.data));
  }

  function levelInfo(xp = state.data?.xp || 0) {
    const level = Math.max(1, Math.min(30, 1 + Math.floor(Math.sqrt(xp / 38))));
    const currentFloor = Math.round(38 * Math.pow(level - 1, 2));
    const nextFloor = level >= 30 ? currentFloor : Math.round(38 * Math.pow(level, 2));
    const progress = level >= 30 ? 100 : Math.max(0, Math.min(100, Math.round((xp - currentFloor) / Math.max(1, nextFloor - currentFloor) * 100)));
    const title = level >= 25 ? "星火伙伴" : level >= 15 ? "闪耀火伴" : level >= 8 ? "暖暖火伴" : level >= 3 ? "小小火苗" : "初见火花";
    return { level, title, currentFloor, nextFloor, progress };
  }

  function streak() {
    const days = new Set(state.data.activeDays);
    const cursor = new Date();
    cursor.setHours(12, 0, 0, 0);
    if (!days.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    let count = 0;
    while (days.has(dateKey(cursor))) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }

  function summary() {
    if (!state.data) load();
    const info = levelInfo();
    return { ...info, xp: state.data.xp, streak: streak(), today: { ...(state.data.daily[dateKey()] || {}) } };
  }

  function record(type) {
    if (!XP[type]) return summary();
    if (!state.data) load();
    const today = dateKey();
    const daily = state.data.daily[today] || {};
    const used = Math.max(0, Number(daily[type]) || 0);
    if (used >= CAPS[type]) return summary();
    daily[type] = used + 1;
    state.data.daily[today] = daily;
    state.data.xp += XP[type];
    if (!state.data.activeDays.includes(today)) state.data.activeDays.push(today);
    state.data.activeDays = state.data.activeDays.slice(-180);
    const oldDays = Object.keys(state.data.daily).sort().slice(0, -14);
    oldDays.forEach(day => delete state.data.daily[day]);
    save();
    renderBadge();
    renderPanel();
    window.dispatchEvent(new CustomEvent("shiguang:pet-growth", { detail: summary() }));
    return summary();
  }

  function ensureBadge() {
    const figure = document.getElementById("mooPetFigure");
    if (!figure || figure.querySelector(".moo-pet-fire-badge")) return;
    const badge = document.createElement("span");
    badge.className = "moo-pet-fire-badge";
    badge.innerHTML = '<i class="pet-fire-mark" aria-hidden="true"><span></span></i><b></b>';
    badge.setAttribute("aria-label", "桌宠成长等级");
    figure.appendChild(badge);
  }

  function renderBadge() {
    ensureBadge();
    const info = summary();
    const badge = document.querySelector(".moo-pet-fire-badge");
    if (!badge) return;
    badge.querySelector("b").textContent = `Lv.${info.level}`;
    badge.title = `${info.title} · 连续活跃 ${info.streak} 天`;
  }

  function createUI() {
    if (state.root) return;
    const root = document.createElement("section");
    root.className = "pet-growth-root";
    root.id = "petGrowthRoot";
    root.hidden = true;
    root.innerHTML = `
      <div class="pet-growth-mask" data-pet-growth-close></div>
      <article class="pet-growth-panel" role="dialog" aria-modal="true" aria-labelledby="petGrowthTitle">
        <header><button type="button" data-pet-growth-close aria-label="返回">‹</button><div><strong id="petGrowthTitle">桌宠小火伴</strong><span>本机成长记录</span></div><i class="pet-fire-mark is-large" aria-hidden="true"><span></span></i></header>
        <div class="pet-growth-hero">
          <img src="assets/reader-companion.webp" alt="少女与白色小狗桌宠">
          <div><span id="petGrowthTitleText"></span><strong id="petGrowthLevel"></strong><p id="petGrowthStreak"></p></div>
        </div>
        <div class="pet-growth-progress"><div><span>成长经验</span><b id="petGrowthXp"></b></div><progress id="petGrowthProgress" max="100" value="0"></progress></div>
        <section class="pet-growth-tasks">
          <h3>今天的小任务</h3>
          <div id="petGrowthTasks"></div>
        </section>
        <p class="pet-growth-note">等级只保存在这台手机，用来记录日记、聊天和与好友互动的活跃情况；没有排行榜，也不会上传。</p>
      </article>`;
    document.body.appendChild(root);
    root.querySelectorAll("[data-pet-growth-close]").forEach(node => node.addEventListener("click", close));
    state.root = root;
  }

  function renderPanel() {
    if (!state.root) return;
    const info = summary();
    const tasks = [
      ["login", "今日打开应用", CAPS.login, XP.login],
      ["diary", "保存一篇日记", CAPS.diary, XP.diary],
      ["ai", "完成一次 AI 对话", CAPS.ai, XP.ai],
      ["friend", "发送或收到好友消息", CAPS.friend, XP.friend]
    ];
    document.getElementById("petGrowthTitleText").textContent = info.title;
    document.getElementById("petGrowthLevel").textContent = `等级 ${info.level}`;
    document.getElementById("petGrowthStreak").textContent = `连续活跃 ${info.streak} 天`;
    document.getElementById("petGrowthXp").textContent = info.level >= 30 ? `${info.xp} · 已满级` : `${info.xp} / ${info.nextFloor}`;
    document.getElementById("petGrowthProgress").value = info.progress;
    document.getElementById("petGrowthTasks").innerHTML = tasks.map(([key, label, cap, xp]) => {
      const count = Math.min(cap, Number(info.today[key]) || 0);
      return `<div class="${count >= cap ? "is-done" : ""}"><span>${count >= cap ? "✓" : "○"}</span><p><b>${label}</b><small>${count}/${cap} 次 · 每次 +${xp} 经验</small></p></div>`;
    }).join("");
  }

  function open() {
    createUI();
    renderPanel();
    state.root.hidden = false;
    document.body.classList.add("pet-growth-open");
  }

  function close() {
    if (!state.root) return;
    state.root.hidden = true;
    document.body.classList.remove("pet-growth-open");
  }

  function init() {
    load();
    createUI();
    window.setTimeout(renderBadge, 120);
    record("login");
    return summary();
  }

  window.PetStreak = Object.freeze({ init, record, summary, open, close, renderBadge });
})();
