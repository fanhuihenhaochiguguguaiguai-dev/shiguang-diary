(function () {
  "use strict";

  const PROFILE_KEY = "shiguang-profile-v1";
  const FIRST_USE_KEY = "shiguang-profile-first-use-v1";
  const PET_FIRST_KEY = "diary_pet_first_seen";
  const DEFAULT_PROFILE = Object.freeze({
    version: 1,
    nickname: "拾光的人",
    signature: "把生活轻轻写下来。",
    greeting: "今天过得怎么样？",
    birthday: "",
    commonMood: "😌 平静",
    defaultFont: "",
    defaultTheme: "dusk",
    petCallName: "你",
    createdAt: new Date().toISOString()
  });

  const state = {
    profile: null,
    root: null,
    drawer: null,
    mask: null,
    page: null,
    edit: null,
    crop: null,
    avatarInput: null,
    coverInput: null,
    avatarUrl: "",
    coverUrl: "",
    opened: false,
    pageOpened: false,
    gesture: null,
    closeGesture: null,
    cropState: null,
    cleanup: []
  };

  const bridge = () => window.DiaryAppBridge;
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

  function safeParse(value, fallback) {
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }

  function loadProfile() {
    const saved = safeParse(localStorage.getItem(PROFILE_KEY), {});
    state.profile = { ...DEFAULT_PROFILE, ...(saved && typeof saved === "object" ? saved : {}) };
    const legacyThemes = { sunset: "dusk", moon: "star" };
    state.profile.defaultTheme = legacyThemes[state.profile.defaultTheme] || state.profile.defaultTheme || "dusk";
    if (!window.ShiguangThemeManager?.THEMES?.[state.profile.defaultTheme]) state.profile.defaultTheme = "dusk";
    if (!localStorage.getItem(FIRST_USE_KEY)) localStorage.setItem(FIRST_USE_KEY, state.profile.createdAt || new Date().toISOString());
    if (!localStorage.getItem(PET_FIRST_KEY)) localStorage.setItem(PET_FIRST_KEY, new Date().toISOString());
  }

  function saveProfile(next) {
    state.profile = { ...state.profile, ...next, version: 1 };
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(state.profile));
      applyProfileToApp();
      renderAll();
      window.dispatchEvent(new CustomEvent("shiguang:profile-updated", { detail: { ...state.profile } }));
      return true;
    } catch (error) {
      console.error("profile save failed", error);
      bridge()?.notify?.("个人资料保存失败，请检查本机存储空间");
      return false;
    }
  }

  function dateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = n => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function diffDays(from, to = new Date()) {
    const a = new Date(from);
    const b = new Date(to);
    if (Number.isNaN(a.getTime())) return 1;
    a.setHours(0, 0, 0, 0);
    b.setHours(0, 0, 0, 0);
    return Math.max(1, Math.floor((b - a) / 86400000) + 1);
  }

  function computeStats() {
    const diaries = bridge()?.getDiaries?.() || [];
    const uniqueDates = [...new Set(diaries.map(item => item.date).filter(Boolean))].sort();
    const firstDate = uniqueDates[0] || localStorage.getItem(FIRST_USE_KEY) || state.profile.createdAt;
    const today = dateKey(new Date());
    const currentMonth = today.slice(0, 7);
    const totalWords = diaries.reduce((sum, diary) => sum + String(diary.content || "").replace(/\s/g, "").length, 0);
    const moodMap = new Map();
    const tagMap = new Map();
    const hourMap = new Map();
    const monthMap = new Map();
    diaries.forEach(diary => {
      if (diary.mood) moodMap.set(diary.mood, (moodMap.get(diary.mood) || 0) + 1);
      (diary.tags || []).forEach(tag => tagMap.set(tag, (tagMap.get(tag) || 0) + 1));
      const time = new Date(diary.confirmedAt || diary.createdAt || "");
      if (!Number.isNaN(time.getTime())) {
        const hour = time.getHours();
        const slot = hour < 6 ? "深夜" : hour < 11 ? "上午" : hour < 14 ? "中午" : hour < 18 ? "下午" : "晚上";
        hourMap.set(slot, (hourMap.get(slot) || 0) + 1);
      }
      const month = String(diary.date || "").slice(0, 7);
      if (month) monthMap.set(month, (monthMap.get(month) || 0) + 1);
    });

    let longest = 0;
    let run = 0;
    let previous = null;
    uniqueDates.forEach(key => {
      const current = new Date(`${key}T12:00:00`);
      if (previous && Math.round((current - previous) / 86400000) === 1) run += 1;
      else run = 1;
      longest = Math.max(longest, run);
      previous = current;
    });

    const topEntries = map => [...map.entries()].sort((a, b) => b[1] - a[1]);
    return {
      diaries,
      total: diaries.length,
      totalWords,
      currentStreak: bridge()?.getStreak?.() || 0,
      longestStreak: longest,
      monthCount: diaries.filter(item => String(item.date || "").slice(0, 7) === currentMonth).length,
      daysUsed: diffDays(firstDate),
      petDays: diffDays(localStorage.getItem(PET_FIRST_KEY) || state.profile.createdAt),
      favoriteCount: diaries.filter(item => item.isFavorite).length,
      pinnedCount: diaries.filter(item => item.isPinned).length,
      topMoods: topEntries(moodMap),
      topTags: topEntries(tagMap),
      topHours: topEntries(hourMap),
      monthTrend: topEntries(monthMap).sort((a, b) => a[0].localeCompare(b[0])).slice(-12),
      recent: [...diaries].sort((a, b) => String(b.updatedAt || b.confirmedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.confirmedAt || a.createdAt || ""))).slice(0, 5)
    };
  }

  function createUI() {
    if ($("profileCenterRoot")) return;
    const root = document.createElement("div");
    root.id = "profileCenterRoot";
    root.className = "profile-center-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="profile-drawer-mask" id="profileDrawerMask"></div>
      <aside class="profile-drawer" id="profileDrawer" aria-label="个人中心侧边栏">
        <header class="profile-drawer-header">
          <button class="profile-drawer-close" id="profileDrawerClose" type="button" aria-label="关闭个人中心">×</button>
          <button class="profile-cover" id="profileHeaderOpen" type="button" aria-label="打开个人主页">
            <span class="profile-cover-shade"></span>
            <span class="profile-avatar profile-avatar-lg" data-profile-avatar><span data-profile-initial>拾</span></span>
            <span class="profile-copy"><b data-profile-name>拾光的人</b><small data-profile-signature>把生活轻轻写下来。</small></span>
          </button>
          <div class="profile-compact-stats" id="profileCompactStats"></div>
          <button class="profile-edit-entry" id="profileEditEntry" type="button">编辑个人资料</button>
        </header>
        <nav class="profile-menu" aria-label="个人中心功能">
          <button data-profile-route="diaries" type="button"><span>▤</span><b>我的日记</b><small>时间、心情、标签与月份</small><i>›</i></button>
          <button data-profile-route="stats" type="button"><span>⌁</span><b>数据统计</b><small>真实记录趋势与写作习惯</small><i>›</i></button>
          <button data-profile-route="favorites" type="button"><span>♡</span><b>我的收藏</b><small>日记与桌宠回复</small><i>›</i></button>
          <button data-profile-route="draft" type="button"><span>□</span><b>草稿箱</b><small>继续未完成的日记</small><i>›</i></button>
          <button data-profile-route="trash" type="button"><span>⌫</span><b>回收站</b><small>恢复或彻底删除</small><i>›</i></button>
          <button data-profile-route="pet" type="button"><span>♧</span><b>桌宠与聊天</b><small>陪伴、对话与权限</small><i>›</i></button>
          <button data-profile-route="appearance" type="button"><span>◐</span><b>外观与主题</b><small>纸张、字体与动画</small><i>›</i></button>
          <button data-profile-route="backup" type="button"><span>⇩</span><b>数据备份与恢复</b><small>导出、导入和本地备份</small><i>›</i></button>
          <button data-profile-route="privacy" type="button"><span>◇</span><b>AI 与数据权限</b><small>日记读取、记忆与语音权限</small><i>›</i></button>
          <button data-profile-route="settings" type="button"><span>⚙</span><b>设置与帮助</b><small>通用设置与版本信息</small><i>›</i></button>
        </nav>
        <footer class="profile-drawer-footer">拾光日记 · WebCat 8</footer>
      </aside>
    `;
    document.body.appendChild(root);
    state.root = root;
    state.drawer = $("profileDrawer");
    state.mask = $("profileDrawerMask");

    const page = document.createElement("section");
    page.id = "profilePersonalPage";
    page.className = "profile-personal-page";
    page.setAttribute("aria-hidden", "true");
    page.innerHTML = `
      <div class="profile-page-shell">
        <header class="profile-page-topbar">
          <button id="profilePageBack" type="button" aria-label="返回">‹</button>
          <strong>我的个人空间</strong>
          <button id="profilePageEdit" type="button">编辑</button>
        </header>
        <div id="profilePageContent"></div>
      </div>
    `;
    document.body.appendChild(page);
    state.page = page;

    const edit = document.createElement("div");
    edit.id = "profileEditModal";
    edit.className = "profile-form-modal";
    edit.setAttribute("aria-hidden", "true");
    edit.innerHTML = `
      <div class="profile-form-card" role="dialog" aria-modal="true" aria-labelledby="profileFormTitle">
        <header><h2 id="profileFormTitle">编辑个人资料</h2><button id="profileFormClose" type="button">×</button></header>
        <div class="profile-media-editor">
          <div class="profile-edit-cover" id="profileEditCover"></div>
          <button class="profile-avatar profile-avatar-edit" id="profileAvatarEditBtn" type="button"><span data-profile-initial>拾</span></button>
          <div><button class="profile-mini-btn" id="profileCoverEditBtn" type="button">更换封面</button><button class="profile-mini-btn" id="profileAvatarResetBtn" type="button">恢复默认头像</button></div>
        </div>
        <form id="profileForm">
          <label>昵称<input name="nickname" maxlength="24" required></label>
          <label>个性签名<textarea name="signature" maxlength="100" rows="3"></textarea></label>
          <label>默认问候语<input name="greeting" maxlength="40"></label>
          <label>生日或纪念日<input name="birthday" type="date"></label>
          <label>常用心情<select name="commonMood"><option>😀 很开心</option><option>🙂 开心</option><option>😌 平静</option><option>😔 低落</option><option>😣 焦虑</option></select></label>
          <label>默认日记字体<select name="defaultFont" id="profileFontSelect"><option value="">沿用当前设置</option></select></label>
          <label>默认日记主题<select name="defaultTheme"><option value="dusk">黄昏日记</option><option value="mist">清晨薄雾</option><option value="forest">森林书页</option><option value="rain">雨夜窗边</option><option value="star">星空晚记</option><option value="paper">极简纸张</option></select></label>
          <label>桌宠对你的称呼<input name="petCallName" maxlength="20" placeholder="例如：小拾、主人、你的名字"></label>
          <button class="profile-save-btn" type="submit">保存个人资料</button>
        </form>
      </div>
    `;
    document.body.appendChild(edit);
    state.edit = edit;

    const crop = document.createElement("div");
    crop.id = "profileCropModal";
    crop.className = "profile-crop-modal";
    crop.setAttribute("aria-hidden", "true");
    crop.innerHTML = `
      <div class="profile-crop-card" role="dialog" aria-modal="true" aria-label="裁剪头像">
        <header><button id="profileCropCancel" type="button">取消</button><strong>移动和缩放头像</strong><button id="profileCropSave" type="button">保存</button></header>
        <div class="profile-crop-stage"><canvas id="profileCropCanvas" width="560" height="560"></canvas><span class="profile-crop-ring"></span></div>
        <label>缩放<input id="profileCropZoom" type="range" min="1" max="3" step="0.01" value="1"></label>
      </div>
    `;
    document.body.appendChild(crop);
    state.crop = crop;

    state.avatarInput = document.createElement("input");
    state.avatarInput.type = "file";
    state.avatarInput.accept = "image/*";
    state.avatarInput.hidden = true;
    document.body.appendChild(state.avatarInput);
    state.coverInput = document.createElement("input");
    state.coverInput.type = "file";
    state.coverInput.accept = "image/*";
    state.coverInput.hidden = true;
    document.body.appendChild(state.coverInput);
  }

  function bindUI() {
    state.mask.addEventListener("click", close);
    $("profileDrawerClose").addEventListener("click", close);
    $("profileHeaderOpen").addEventListener("click", () => openProfilePage("overview"));
    $("profileEditEntry").addEventListener("click", openEdit);
    $("profilePageBack").addEventListener("click", closeProfilePage);
    $("profilePageEdit").addEventListener("click", openEdit);
    $("profileFormClose").addEventListener("click", closeEdit);
    $("profileAvatarEditBtn").addEventListener("click", () => state.avatarInput.click());
    $("profileCoverEditBtn").addEventListener("click", () => state.coverInput.click());
    $("profileAvatarResetBtn").addEventListener("click", resetAvatar);
    $("profileCropCancel").addEventListener("click", closeCrop);
    $("profileCropSave").addEventListener("click", saveCroppedAvatar);
    $("profileCropZoom").addEventListener("input", event => {
      if (!state.cropState) return;
      state.cropState.zoom = Number(event.target.value) || 1;
      drawCrop();
    });
    $("profileForm").addEventListener("submit", submitProfile);
    state.avatarInput.addEventListener("change", event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) openCrop(file);
    });
    state.coverInput.addEventListener("change", event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) saveCover(file);
    });
    state.root.addEventListener("click", event => {
      const route = event.target.closest("[data-profile-route]")?.dataset.profileRoute;
      if (route) routeTo(route);
    });
    state.page.addEventListener("click", event => {
      const diary = event.target.closest("[data-profile-diary]")?.dataset.profileDiary;
      if (diary) {
        closeProfilePage();
        bridge()?.openDiary?.(diary);
      }
      const action = event.target.closest("[data-profile-page-action]")?.dataset.profilePageAction;
      if (action === "chat") window.PetChat?.open?.();
      if (action === "all") { closeProfilePage(); bridge()?.openCollection?.("all"); }
      if (action === "favorite") { renderProfilePage("favorites"); state.page.querySelector(".profile-page-shell").scrollTop = 0; }
    });
    bindDrawerGestures();
    bindCropGestures();
    window.addEventListener("resize", () => state.opened && applyProgress(1), { passive: true });
    window.addEventListener("orientationchange", () => window.setTimeout(() => state.opened && applyProgress(1), 120), { passive: true });
    window.addEventListener("shiguang:profile-avatar-updated", refreshMedia);
  }

  function bindDrawerGestures() {
    document.addEventListener("pointerdown", event => {
      if (state.opened || state.pageOpened || event.pointerType === "mouse") return;
      if (event.clientX > 26 || !gestureAllowed(event.target)) return;
      const view = bridge()?.getCurrentView?.() || "home";
      if (!["home", "search", "calendar", "settings"].includes(view)) return;
      state.gesture = { id: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastAt: performance.now(), horizontal: false };
    }, true);

    document.addEventListener("pointermove", event => {
      const gesture = state.gesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = Math.max(0, event.clientX - gesture.startX);
      const dy = Math.abs(event.clientY - gesture.startY);
      if (!gesture.horizontal && dx < 7) return;
      if (!gesture.horizontal && dy > dx * .82) { state.gesture = null; return; }
      gesture.horizontal = true;
      const width = drawerWidth();
      applyProgress(Math.min(1, dx / width), true);
      gesture.lastX = event.clientX;
      gesture.lastAt = performance.now();
      event.preventDefault();
    }, { passive: false, capture: true });

    const finish = event => {
      const gesture = state.gesture;
      if (!gesture || (event.pointerId != null && gesture.id !== event.pointerId)) return;
      const dx = Math.max(0, (event.clientX || gesture.lastX) - gesture.startX);
      const elapsed = Math.max(16, performance.now() - gesture.lastAt);
      const velocity = Math.max(0, ((event.clientX || gesture.lastX) - gesture.lastX) / elapsed);
      state.gesture = null;
      if (dx > drawerWidth() * .34 || velocity > .55) open();
      else close();
    };
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", finish, true);

    state.drawer.addEventListener("pointerdown", event => {
      if (!state.opened || event.pointerType === "mouse" || event.target.closest("button,input,textarea,select")) return;
      state.closeGesture = { id: event.pointerId, startX: event.clientX, startY: event.clientY, horizontal: false };
    });
    state.drawer.addEventListener("pointermove", event => {
      const gesture = state.closeGesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = Math.min(0, event.clientX - gesture.startX);
      const dy = Math.abs(event.clientY - gesture.startY);
      if (!gesture.horizontal && Math.abs(dx) < 7) return;
      if (!gesture.horizontal && dy > Math.abs(dx) * .9) { state.closeGesture = null; return; }
      gesture.horizontal = true;
      applyProgress(Math.max(0, 1 + dx / drawerWidth()), true);
      event.preventDefault();
    }, { passive: false });
    const finishClose = event => {
      const gesture = state.closeGesture;
      if (!gesture || (event.pointerId != null && gesture.id !== event.pointerId)) return;
      const dx = Math.min(0, (event.clientX || gesture.startX) - gesture.startX);
      state.closeGesture = null;
      if (Math.abs(dx) > drawerWidth() * .25) close(); else open();
    };
    state.drawer.addEventListener("pointerup", finishClose);
    state.drawer.addEventListener("pointercancel", finishClose);
  }

  function gestureAllowed(target) {
    if (!target || document.querySelector(".app-dialog.show,.utility-modal.show,.profile-form-modal.is-open,.profile-crop-modal.is-open,.pet-chat-root.is-open")) return false;
    if (target.closest("input,textarea,select,[contenteditable='true'],figure,img,.calendar,.reader-images,.search-filter-chips,.editor")) return false;
    const selection = window.getSelection?.();
    return !selection || selection.isCollapsed;
  }

  function drawerWidth() {
    return Math.min(372, Math.max(284, innerWidth * .86));
  }

  function applyProgress(progress, dragging = false, keepVisible = false) {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    state.root.classList.toggle("is-active", p > 0 || keepVisible);
    state.root.classList.toggle("is-dragging", dragging);
    state.root.style.setProperty("--profile-progress", String(p));
    state.root.setAttribute("aria-hidden", p === 0 ? "true" : "false");
    document.documentElement.style.setProperty("--profile-progress", String(p));
    document.body.classList.toggle("profile-drawer-dragging", dragging && p > 0);
  }

  function open() {
    if (state.pageOpened || bridge()?.getCurrentView?.() === "write") return false;
    state.opened = true;
    document.body.classList.add("profile-drawer-open");
    applyProgress(1, false);
    state.drawer.scrollTop = 0;
    window.PetManager?.pause?.();
    return true;
  }

  function close() {
    if (state.crop?.classList.contains("is-open")) { closeCrop(); return true; }
    if (state.edit?.classList.contains("is-open")) { closeEdit(); return true; }
    if (state.pageOpened) { closeProfilePage(); return true; }
    const wasVisible = state.opened || state.root?.classList.contains("is-active");
    state.opened = false;
    state.gesture = null;
    state.closeGesture = null;
    document.body.classList.remove("profile-drawer-open", "profile-drawer-dragging");
    applyProgress(0, false, wasVisible);
    window.setTimeout(() => {
      if (!state.opened) applyProgress(0, false, false);
      if (!state.pageOpened && !window.PetChat?.isOpen?.()) window.PetManager?.resume?.();
    }, wasVisible ? 310 : 0);
    return true;
  }

  function routeTo(route) {
    if (route === "diaries") { close(); bridge()?.openCollection?.("all"); return; }
    if (route === "stats") { openProfilePage("stats"); return; }
    if (route === "favorites") { openProfilePage("favorites"); return; }
    if (route === "draft") { openProfilePage("draft"); return; }
    if (route === "pet") { close(); window.PetChat?.openManager?.(); return; }
    if (route === "trash") return openSettingsSection(".trash-list");
    if (route === "privacy") { close(); window.PetChat?.openManager?.(); return; }
    if (["appearance", "backup", "settings"].includes(route)) return openSettingsSection(route === "appearance" ? "#appearanceThemeCard" : route === "backup" ? "#eventNode041" : "#settings");
  }

  function openSettingsSection(selector) {
    close();
    bridge()?.showView?.("settings");
    window.setTimeout(() => document.querySelector(selector)?.scrollIntoView({ behavior: "smooth", block: "center" }), 180);
  }

  function openProfilePage(section = "overview") {
    close();
    state.pageOpened = true;
    document.body.classList.add("profile-page-open");
    state.page.classList.add("is-open");
    state.page.setAttribute("aria-hidden", "false");
    renderProfilePage(section);
    state.page.querySelector(".profile-page-shell").scrollTop = 0;
    window.PetManager?.pause?.();
  }

  function closeProfilePage() {
    state.pageOpened = false;
    document.body.classList.remove("profile-page-open");
    state.page.classList.remove("is-open");
    state.page.setAttribute("aria-hidden", "true");
    window.PetManager?.resume?.();
  }

  function renderAll() {
    renderDrawer();
    if (state.pageOpened) renderProfilePage("overview");
  }

  function renderDrawer() {
    const stats = computeStats();
    state.root.querySelectorAll("[data-profile-name]").forEach(node => node.textContent = state.profile.nickname);
    state.root.querySelectorAll("[data-profile-signature]").forEach(node => node.textContent = state.profile.signature || "把生活轻轻写下来。");
    $("profileCompactStats").innerHTML = `
      <div><b>${stats.daysUsed}</b><span>使用天数</span></div>
      <div><b>${stats.total}</b><span>日记篇数</span></div>
      <div><b>${stats.currentStreak}</b><span>连续天数</span></div>
      <div><b>${stats.monthCount}</b><span>本月记录</span></div>`;
  }

  function renderProfilePage(section = "overview") {
    const stats = computeStats();
    const maxMonth = Math.max(1, ...stats.monthTrend.map(([, count]) => count));
    const draft = bridge()?.getDraft?.();
    const hasDraft = Boolean(draft && (String(draft.title || "").trim() || String(draft.content || "").trim()));
    const topMoods = stats.topMoods.slice(0, 5);
    const topTags = stats.topTags.slice(0, 8);
    const petFavorites = safeParse(localStorage.getItem("shiguang-pet-reply-favorites-v1"), []);
    const favoriteDiaries = stats.diaries.filter(item => item.isFavorite).slice(0, 8);
    $("profilePageContent").innerHTML = `
      <section class="profile-hero-card">
        <div class="profile-page-cover" data-profile-cover></div>
        <div class="profile-page-identity">
          <span class="profile-avatar profile-avatar-xl" data-profile-avatar><span data-profile-initial>拾</span></span>
          <div><h1>${esc(state.profile.nickname)}</h1><p>${esc(state.profile.signature || "把生活轻轻写下来。")}</p></div>
        </div>
        <div class="profile-hero-stats"><div><b>${stats.daysUsed}</b><span>日记使用天数</span></div><div><b>${stats.total}</b><span>累计日记</span></div><div><b>${stats.currentStreak}</b><span>连续记录</span></div><div><b>${stats.petDays}</b><span>桌宠陪伴</span></div></div>
      </section>
      ${section === "draft" ? `<section class="profile-section"><div class="profile-section-head"><h2>草稿箱</h2></div>${hasDraft ? `<div class="profile-draft-card"><b>${esc(draft.title || "未命名草稿")}</b><p>${esc(String(draft.content || "").slice(0, 100) || "草稿中包含图片或排版内容")}</p><span>${esc(draft.savedAt ? new Date(draft.savedAt).toLocaleString("zh-CN") : "已保存在本机")}</span><button data-profile-page-action="all" type="button">返回日记列表继续处理</button></div>` : '<div class="profile-empty">目前没有未完成草稿。</div>'}</section>` : ""}
      ${section === "favorites" ? `<section class="profile-section"><div class="profile-section-head"><h2>我的收藏</h2><span>日记与桌宠回复分别保存</span></div><h3 class="profile-subtitle">收藏日记</h3><div class="profile-recent-list">${favoriteDiaries.length ? favoriteDiaries.map(diary => `<button data-profile-diary="${esc(diary.id)}" type="button"><span>${esc(String(diary.date || "").slice(5).replace("-", "."))}</span><div><b>${esc(diary.title || "未命名日记")}</b><p>${esc(String(diary.content || "").replace(/\s+/g, " ").slice(0, 66) || "还没有正文")}</p></div><i>›</i></button>`).join("") : '<div class="profile-empty">还没有收藏日记。</div>'}</div><h3 class="profile-subtitle">收藏的桌宠回复</h3><div class="profile-pet-favorites">${petFavorites.length ? petFavorites.slice(-12).reverse().map(item => `<blockquote>${esc(item.text || "")}</blockquote>`).join("") : '<div class="profile-empty">还没有收藏桌宠回复。</div>'}</div></section>` : ""}
      <section class="profile-section">
        <div class="profile-section-head"><h2>记录概览</h2><button data-profile-page-action="all" type="button">全部日记</button></div>
        <div class="profile-stat-grid"><div><b>${stats.totalWords.toLocaleString("zh-CN")}</b><span>总写作字数</span></div><div><b>${stats.longestStreak}</b><span>最长连续天数</span></div><div><b>${stats.monthCount}</b><span>本月记录</span></div><div><b>${stats.favoriteCount}</b><span>收藏日记</span></div></div>
      </section>
      <section class="profile-section">
        <div class="profile-section-head"><h2>月度趋势</h2><span>最近 12 个月</span></div>
        <div class="profile-month-chart">${stats.monthTrend.length ? stats.monthTrend.map(([month, count]) => `<div><i style="height:${Math.max(8, Math.round(count / maxMonth * 82))}px"></i><small>${esc(month.slice(5))}月</small><b>${count}</b></div>`).join("") : '<p class="profile-empty">开始写日记后，这里会出现真实趋势。</p>'}</div>
      </section>
      <section class="profile-section profile-two-column">
        <div><div class="profile-section-head"><h2>心情分布</h2></div><div class="profile-chip-list">${topMoods.length ? topMoods.map(([mood, count]) => `<span>${esc(mood)} · ${count}</span>`).join("") : '<span>暂无记录</span>'}</div></div>
        <div><div class="profile-section-head"><h2>常用标签</h2></div><div class="profile-chip-list">${topTags.length ? topTags.map(([tag, count]) => `<span>#${esc(tag)} · ${count}</span>`).join("") : '<span>暂无标签</span>'}</div></div>
      </section>
      <section class="profile-section">
        <div class="profile-section-head"><h2>最近日记</h2><button data-profile-page-action="favorite" type="button">我的收藏</button></div>
        <div class="profile-recent-list">${stats.recent.length ? stats.recent.map(diary => `<button data-profile-diary="${esc(diary.id)}" type="button"><span>${esc(String(diary.date || "").slice(5).replace("-", "."))}</span><div><b>${esc(diary.title || "未命名日记")}</b><p>${esc(String(diary.content || "").replace(/\s+/g, " ").slice(0, 66) || "还没有正文")}</p></div><i>›</i></button>`).join("") : '<div class="profile-empty">还没有日记。</div>'}</div>
      </section>
      <section class="profile-section profile-pet-card"><div><h2>桌宠聊天空间</h2><p>保留原少女和小狗形象，用自然连续的 AI 对话整理想法，或在明确授权后回顾当前日记。</p></div><button data-profile-page-action="chat" type="button">打开聊天</button></section>
    `;
    refreshMedia();
  }

  function openEdit() {
    close();
    const form = $("profileForm");
    const fontSelect = $("profileFontSelect");
    const options = bridge()?.getFontOptions?.() || [];
    fontSelect.innerHTML = '<option value="">沿用当前设置</option>' + options.map(item => `<option value="${esc(item.family)}">${esc(item.name)}</option>`).join("");
    Object.entries(state.profile).forEach(([key, value]) => {
      if (form.elements[key]) form.elements[key].value = value ?? "";
    });
    state.edit.classList.add("is-open");
    state.edit.setAttribute("aria-hidden", "false");
    document.body.classList.add("profile-modal-open");
    refreshMedia();
  }

  function closeEdit() {
    state.edit.classList.remove("is-open");
    state.edit.setAttribute("aria-hidden", "true");
    document.body.classList.remove("profile-modal-open");
  }

  async function submitProfile(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (!String(data.nickname || "").trim()) return bridge()?.notify?.("昵称不能为空");
    const saved = saveProfile({
      nickname: String(data.nickname).trim(),
      signature: String(data.signature || "").trim(),
      greeting: String(data.greeting || "").trim() || DEFAULT_PROFILE.greeting,
      birthday: String(data.birthday || ""),
      commonMood: String(data.commonMood || DEFAULT_PROFILE.commonMood),
      defaultFont: String(data.defaultFont || ""),
      defaultTheme: String(data.defaultTheme || "dusk"),
      petCallName: String(data.petCallName || "").trim() || "你"
    });
    if (!saved) return;
    if (data.defaultFont) await bridge()?.setDefaultBodyFont?.(data.defaultFont);
    bridge()?.setReaderTheme?.(data.defaultTheme || "dusk");
    closeEdit();
    bridge()?.notify?.("个人资料已保存在本机");
  }

  function applyProfileToApp() {
    const greeting = document.querySelector("#home .home-top .hello h1");
    if (greeting && state.profile.greeting) greeting.textContent = state.profile.greeting;
    document.documentElement.dataset.profileTheme = state.profile.defaultTheme || "dusk";
  }

  async function refreshMedia() {
    if (state.avatarUrl) { URL.revokeObjectURL(state.avatarUrl); state.avatarUrl = ""; }
    if (state.coverUrl) { URL.revokeObjectURL(state.coverUrl); state.coverUrl = ""; }
    const initial = (state.profile.nickname || "拾").trim().slice(0, 1);
    document.querySelectorAll("[data-profile-initial]").forEach(node => node.textContent = initial);
    try {
      const avatar = await window.getAsset?.("profile-avatar");
      if (avatar) state.avatarUrl = URL.createObjectURL(avatar);
    } catch (_) {}
    try {
      const cover = await window.getAsset?.("profile-cover");
      if (cover) state.coverUrl = URL.createObjectURL(cover);
    } catch (_) {}
    document.querySelectorAll("[data-profile-avatar]").forEach(node => {
      node.style.backgroundImage = state.avatarUrl ? `url("${state.avatarUrl}")` : "";
      node.classList.toggle("has-image", Boolean(state.avatarUrl));
    });
    document.querySelectorAll("[data-profile-cover],#profileEditCover,.profile-cover").forEach(node => {
      if (state.coverUrl) node.style.setProperty("--profile-cover-image", `url("${state.coverUrl}")`);
      else node.style.removeProperty("--profile-cover-image");
    });
  }

  async function resetAvatar() {
    const confirmed = await window.AppDialog?.confirm?.("只恢复默认头像，不会删除日记或个人资料。", { title: "恢复默认头像", confirmText: "恢复" });
    if (confirmed === false) return;
    try {
      await window.deleteAsset?.("profile-avatar");
      await window.applyProfileAvatar?.();
      await refreshMedia();
      bridge()?.notify?.("头像已恢复默认");
    } catch (_) { bridge()?.notify?.("恢复头像失败"); }
  }

  function openCrop(file) {
    if (!file.type.startsWith("image/")) return bridge()?.notify?.("请选择图片文件");
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = $("profileCropCanvas");
      const base = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      state.cropState = { image, base, zoom: 1, offsetX: 0, offsetY: 0, pointer: null };
      $("profileCropZoom").value = "1";
      state.crop.classList.add("is-open");
      state.crop.setAttribute("aria-hidden", "false");
      drawCrop();
    };
    image.onerror = () => { URL.revokeObjectURL(url); bridge()?.notify?.("头像图片读取失败"); };
    image.src = url;
  }

  function closeCrop() {
    state.crop.classList.remove("is-open");
    state.crop.setAttribute("aria-hidden", "true");
    state.cropState = null;
  }

  function bindCropGestures() {
    const canvas = $("profileCropCanvas");
    canvas.addEventListener("pointerdown", event => {
      if (!state.cropState) return;
      state.cropState.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: state.cropState.offsetX, oy: state.cropState.offsetY };
      canvas.setPointerCapture?.(event.pointerId);
    });
    canvas.addEventListener("pointermove", event => {
      const pointer = state.cropState?.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      const rect = canvas.getBoundingClientRect();
      const factor = canvas.width / rect.width;
      state.cropState.offsetX = pointer.ox + (event.clientX - pointer.x) * factor;
      state.cropState.offsetY = pointer.oy + (event.clientY - pointer.y) * factor;
      drawCrop();
      event.preventDefault();
    }, { passive: false });
    const end = event => { if (state.cropState?.pointer?.id === event.pointerId) state.cropState.pointer = null; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  function drawCrop(targetCanvas = $("profileCropCanvas")) {
    const crop = state.cropState;
    if (!crop || !targetCanvas) return;
    const ctx = targetCanvas.getContext("2d");
    const scaleFactor = targetCanvas.width / 560;
    const scale = crop.base * crop.zoom * scaleFactor;
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    ctx.fillStyle = "#eee9df";
    ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);
    const w = crop.image.naturalWidth * scale;
    const h = crop.image.naturalHeight * scale;
    ctx.drawImage(crop.image, (targetCanvas.width - w) / 2 + crop.offsetX * scaleFactor, (targetCanvas.height - h) / 2 + crop.offsetY * scaleFactor, w, h);
  }

  async function saveCroppedAvatar() {
    if (!state.cropState) return;
    const output = document.createElement("canvas");
    output.width = 512;
    output.height = 512;
    drawCrop(output);
    const blob = await new Promise(resolve => output.toBlob(resolve, "image/webp", .84));
    if (!blob) return bridge()?.notify?.("头像裁剪失败");
    try {
      await window.putAsset?.("profile-avatar", blob);
      await window.applyProfileAvatar?.();
      closeCrop();
      await refreshMedia();
      bridge()?.notify?.("头像已裁剪并保存在本机");
    } catch (error) {
      console.error(error);
      bridge()?.notify?.("头像保存失败");
    }
  }

  async function saveCover(file) {
    if (!file.type.startsWith("image/")) return bridge()?.notify?.("请选择图片文件");
    try {
      const image = await loadImage(file);
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 600;
      const ctx = canvas.getContext("2d");
      const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .8));
      if (!blob) throw new Error("cover encode failed");
      await window.putAsset?.("profile-cover", blob);
      await refreshMedia();
      bridge()?.notify?.("个人封面已保存");
    } catch (error) {
      console.error(error);
      bridge()?.notify?.("封面图片读取失败");
    }
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image load failed")); };
      image.src = url;
    });
  }

  const ProfileCenter = {
    init() {
      loadProfile();
      createUI();
      bindUI();
      renderAll();
      applyProfileToApp();
      refreshMedia();
      return this;
    },
    open,
    close,
    isOpen() { return state.opened || state.pageOpened || state.edit?.classList.contains("is-open") || state.crop?.classList.contains("is-open"); },
    openProfilePage,
    closeProfilePage,
    openEdit,
    getProfile() { return { ...state.profile }; },
    saveProfile,
    refresh() { renderAll(); refreshMedia(); }
  };

  window.ProfileCenter = ProfileCenter;
  document.addEventListener("DOMContentLoaded", () => ProfileCenter.init(), { once: true });
})();
