(function () {
  "use strict";

  const STORAGE_KEY = "shiguang-reader-theme-v1";
  const LEGACY_MAP = Object.freeze({ sunset: "dusk", moon: "star", rain: "rain" });
  const THEMES = Object.freeze({
    dusk: {
      id: "dusk", name: "黄昏日记", description: "柔和夕阳、远山与湖面，暖米色纸张。",
      preview: "assets/theme-preview/dusk.webp", background: "assets/backgrounds/dusk.webp", paper: "assets/paper/dusk-paper.webp"
    },
    mist: {
      id: "mist", name: "清晨薄雾", description: "浅蓝灰与淡绿色树林，清爽但不刺眼。",
      preview: "assets/theme-preview/mist.webp", background: "assets/backgrounds/mist.webp", paper: "assets/paper/mist-paper.webp"
    },
    forest: {
      id: "forest", name: "森林书页", description: "低饱和树影与自然纤维纸张。",
      preview: "assets/theme-preview/forest.webp", background: "assets/backgrounds/forest.webp", paper: "assets/paper/forest-paper.webp"
    },
    rain: {
      id: "rain", name: "雨夜窗边", description: "深蓝窗景与远处暖灯，静态雨景更省电。",
      preview: "assets/theme-preview/rain.webp", background: "assets/backgrounds/rain.webp", paper: "assets/paper/rain-paper.webp"
    },
    star: {
      id: "star", name: "星空晚记", description: "克制的深蓝星光，适合夜间安静阅读。",
      preview: "assets/theme-preview/star.webp", background: "assets/backgrounds/star.webp", paper: "assets/paper/star-paper.webp"
    },
    paper: {
      id: "paper", name: "极简纸张", description: "无风景干扰，只有真实纸张颗粒与柔和阴影。",
      preview: "assets/theme-preview/paper.webp", background: "assets/backgrounds/paper.webp", paper: "assets/paper/paper-paper.webp"
    }
  });

  const state = {
    root: null,
    selected: "dusk",
    beforePreview: "dusk",
    open: false,
    preload: new Map()
  };

  const normalize = value => {
    const mapped = LEGACY_MAP[value] || value;
    return THEMES[mapped] ? mapped : "dusk";
  };
  const cssAssetPath = value => String(value || "").replace(/^assets\//, "../assets/");

  function preloadTheme(id) {
    const theme = THEMES[normalize(id)];
    if (state.preload.has(theme.id)) return state.preload.get(theme.id);
    const promise = Promise.all([theme.background, theme.paper].map(src => new Promise(resolve => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = src;
    })));
    state.preload.set(theme.id, promise);
    return promise;
  }

  function syncLegacyControl(id) {
    const select = document.getElementById("readerThemeSetting");
    if (select) select.value = id;
    document.querySelectorAll("[data-theme-current-name]").forEach(node => { node.textContent = THEMES[id].name; });
  }

  function apply(id, options = {}) {
    const safe = normalize(id);
    const previous = document.documentElement.dataset.appTheme;
    document.documentElement.classList.add("theme-is-changing");
    document.documentElement.dataset.appTheme = safe;
    document.documentElement.dataset.readerTheme = safe;
    document.documentElement.style.setProperty("--theme-background-url", `url(\"${cssAssetPath(THEMES[safe].background)}\")`);
    document.documentElement.style.setProperty("--theme-paper-url", `url(\"${cssAssetPath(THEMES[safe].paper)}\")`);
    syncLegacyControl(safe);
    preloadTheme(safe).finally(() => requestAnimationFrame(() => {
      document.documentElement.classList.remove("theme-is-changing");
    }));
    if (options.persist) {
      try { localStorage.setItem(STORAGE_KEY, safe); } catch (_) {}
      window.dispatchEvent(new CustomEvent("shiguang:theme-changed", { detail: { theme: safe, previous } }));
    }
    return safe;
  }

  function createUI() {
    if (document.getElementById("themeGalleryRoot")) return;
    const root = document.createElement("div");
    root.id = "themeGalleryRoot";
    root.className = "theme-gallery-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="theme-gallery-mask" data-theme-gallery-close></div>
      <section class="theme-gallery-panel" role="dialog" aria-modal="true" aria-labelledby="themeGalleryTitle">
        <header><button type="button" data-theme-gallery-cancel>取消</button><div><strong id="themeGalleryTitle">选择日记氛围</strong><span>先预览，确认后再应用</span></div><button type="button" data-theme-gallery-apply>应用</button></header>
        <div class="theme-gallery-grid">
          ${Object.values(THEMES).map(theme => `
            <button class="theme-preview-card" type="button" data-theme-choice="${theme.id}" aria-label="预览${theme.name}">
              <img src="${theme.preview}" alt="${theme.name}主题预览" loading="lazy">
              <span><b>${theme.name}</b><small>${theme.description}</small></span><i>✓</i>
            </button>`).join("")}
        </div>
        <p class="theme-gallery-note">主题只改变外观，不会修改或重新保存任何日记数据。背景加载失败时会自动使用对应渐变色。</p>
      </section>`;
    document.body.appendChild(root);
    state.root = root;
    root.addEventListener("click", event => {
      const choice = event.target.closest("[data-theme-choice]")?.dataset.themeChoice;
      if (choice) preview(choice);
      if (event.target.closest("[data-theme-gallery-apply]")) commit();
      if (event.target.closest("[data-theme-gallery-cancel], [data-theme-gallery-close]")) cancel();
    });
  }

  function syncCards() {
    state.root?.querySelectorAll("[data-theme-choice]").forEach(card => {
      const active = card.dataset.themeChoice === state.selected;
      card.classList.toggle("is-selected", active);
      card.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function open() {
    createUI();
    state.beforePreview = normalize(localStorage.getItem(STORAGE_KEY) || document.documentElement.dataset.appTheme || "dusk");
    state.selected = state.beforePreview;
    syncCards();
    state.open = true;
    state.root.classList.add("is-open");
    state.root.setAttribute("aria-hidden", "false");
    document.body.classList.add("theme-gallery-open");
  }

  function preview(id) {
    state.selected = normalize(id);
    syncCards();
    apply(state.selected, { persist: false });
    preloadTheme(state.selected);
  }

  function closeRoot() {
    state.open = false;
    state.root?.classList.remove("is-open");
    state.root?.setAttribute("aria-hidden", "true");
    document.body.classList.remove("theme-gallery-open");
  }

  function cancel() {
    apply(state.beforePreview, { persist: false });
    closeRoot();
  }

  function commit() {
    apply(state.selected, { persist: true });
    closeRoot();
    window.DiaryAppBridge?.notify?.(`已应用“${THEMES[state.selected].name}”`);
  }

  function init() {
    createUI();
    const saved = normalize(localStorage.getItem(STORAGE_KEY) || "dusk");
    if (localStorage.getItem(STORAGE_KEY) !== saved) {
      try { localStorage.setItem(STORAGE_KEY, saved); } catch (_) {}
    }
    apply(saved, { persist: false });
    document.getElementById("themeGalleryOpen")?.addEventListener("click", open);
    if ((navigator.deviceMemory || 4) <= 2) document.documentElement.dataset.lowPower = "true";
    return saved;
  }

  window.ShiguangThemeManager = Object.freeze({ THEMES, init, apply, open, getCurrent: () => normalize(document.documentElement.dataset.appTheme || localStorage.getItem(STORAGE_KEY) || "dusk"), preload: preloadTheme });
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
