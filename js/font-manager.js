(function () {
  "use strict";

  const SAFE_FALLBACK = 'system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif';
  const ROLE_KEYS = Object.freeze({
    title: "diary_font_title",
    body: "diary_font_body",
    ui: "diary_font_ui"
  });
  const DEFAULTS = Object.freeze({
    title: "Noto Serif SC",
    body: "LXGW WenKai",
    ui: "Noto Sans SC"
  });
  const FONTS = Object.freeze([
    { id: "songti", name: "宋体", family: "Noto Serif SC", note: "离线宋体风格（思源宋体）", license: "SIL OFL 1.1", bundled: true },
    { id: "xingkai", name: "行楷", family: "Ma Shan Zheng", note: "离线行楷风格（马善政体）", license: "SIL OFL 1.1", bundled: true },
    { id: "heiti", name: "黑体", family: "Noto Sans SC", note: "离线黑体风格（思源黑体）", license: "SIL OFL 1.1", bundled: true },
    { id: "lishu", name: "隶书", family: "Long Cang", note: "离线隶书风格（龙藏体）", license: "SIL OFL 1.1", bundled: true },
    { id: "kaiti", name: "楷体", family: "LXGW WenKai", note: "离线楷体风格（霞鹜文楷）", license: "SIL OFL 1.1", bundled: true },
    { id: "fangsong", name: "仿宋", family: "ZCOOL XiaoWei", note: "离线仿宋风格（站酷小薇体）", license: "SIL OFL 1.1", bundled: true },
    { id: "yahei", name: "微软雅黑", family: "MiSans Normal", note: "离线雅黑风格（MiSans）", license: "MiSans License", bundled: true }
  ]);

  const state = {
    roles: { ...DEFAULTS },
    recent: [],
    favorites: new Set(),
    loading: new Map(),
    previewObserver: null
  };

  function validFamily(family) {
    return FONTS.some(font => font.family === family);
  }

  function saveList(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function loadList(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function applyRole(role, family) {
    const defaultValue = DEFAULTS[role] || DEFAULTS.ui;
    const value = validFamily(family) ? family : defaultValue;
    state.roles[role] = value;
    document.documentElement.style.setProperty(`--diary-font-${role}`, `"${value}",${SAFE_FALLBACK}`);
    if (role === "ui") {
      document.documentElement.style.setProperty("--diary-font-pet", `"${value}",${SAFE_FALLBACK}`);
      document.documentElement.style.setProperty("--diary-font-meta", `"${value}",${SAFE_FALLBACK}`);
    }
  }

  const DiaryFontManager = {
    fonts: FONTS,
    safeFallback: SAFE_FALLBACK,

    init() {
      const panel = document.getElementById("fontPanel");
      const writePage = document.getElementById("write");
      if (panel && writePage && panel.parentElement !== writePage) writePage.appendChild(panel);
      Object.entries(ROLE_KEYS).forEach(([role, key]) => {
        applyRole(role, localStorage.getItem(key) || DEFAULTS[role]);
      });
      state.recent = loadList("diary_font_recent").filter(validFamily).slice(0, 6);
      state.favorites = new Set(loadList("diary_font_favorites").filter(validFamily));
      this.ensure(DEFAULTS.ui);
      this.ensure(DEFAULTS.body);
      return this;
    },

    async ensure(family) {
      if (!validFamily(family)) return false;
      if (!document.fonts?.load) return true;
      if (state.loading.has(family)) return state.loading.get(family);
      const loading = Promise.race([
        document.fonts
          .load(`20px "${family}"`, "拾光日记，今天也要认真记录。")
          .then(result => Array.isArray(result) ? result.length > 0 : true)
          .catch(() => true),
        new Promise(resolve => window.setTimeout(() => resolve(true), 1600))
      ])
        .finally(() => state.loading.delete(family));
      state.loading.set(family, loading);
      return loading;
    },

    check(family) {
      return Boolean(validFamily(family) && (
        !document.fonts?.check || document.fonts.check(`16px "${family}"`, "拾光")
      ));
    },

    async setRole(role, family) {
      if (!ROLE_KEYS[role] || !validFamily(family)) return false;
      await this.ensure(family);
      applyRole(role, family);
      localStorage.setItem(ROLE_KEYS[role], family);
      this.remember(family);
      window.dispatchEvent(new CustomEvent("diary-font-change", { detail: { role, family } }));
      return true;
    },

    getRole(role) {
      if (role === "pet" || role === "meta") return state.roles.ui || DEFAULTS.ui;
      return state.roles[role] || DEFAULTS[role] || DEFAULTS.body;
    },

    remember(family) {
      if (!validFamily(family)) return;
      state.recent = [family, ...state.recent.filter(item => item !== family)].slice(0, 6);
      saveList("diary_font_recent", state.recent);
    },

    getRecent() {
      return state.recent.map(family => FONTS.find(font => font.family === family)).filter(Boolean);
    },

    toggleFavorite(family) {
      if (!validFamily(family)) return false;
      if (state.favorites.has(family)) state.favorites.delete(family);
      else state.favorites.add(family);
      saveList("diary_font_favorites", [...state.favorites]);
      return state.favorites.has(family);
    },

    isFavorite(family) {
      return state.favorites.has(family);
    },

    search(query = "", favoritesOnly = false) {
      const value = String(query).trim().toLowerCase();
      return FONTS.filter(font => {
        const matches = !value || `${font.name} ${font.family} ${font.note}`.toLowerCase().includes(value);
        return matches && (!favoritesOnly || state.favorites.has(font.family));
      });
    },

    observePreview(element, family) {
      if (!element) return;
      element.dataset.fontFamily = family;
      if (!("IntersectionObserver" in window)) {
        this.ensure(family).then(ok => {
          if (ok) element.style.fontFamily = `"${family}",${SAFE_FALLBACK}`;
        });
        return;
      }
      if (!state.previewObserver) {
        state.previewObserver = new IntersectionObserver(entries => {
          entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const node = entry.target;
            const fontFamily = node.dataset.fontFamily;
            this.ensure(fontFamily).then(ok => {
              node.dataset.fontLoaded = ok ? "true" : "false";
              if (ok) node.style.fontFamily = `"${fontFamily}",${SAFE_FALLBACK}`;
            });
            state.previewObserver.unobserve(node);
          });
        }, { rootMargin: "120px" });
      }
      state.previewObserver.observe(element);
    },

    reset() {
      Object.entries(ROLE_KEYS).forEach(([role, key]) => {
        localStorage.removeItem(key);
        applyRole(role, DEFAULTS[role]);
      });
      localStorage.removeItem("diary_font_size");
      localStorage.removeItem("diary_line_height");
      localStorage.removeItem("diary_letter_spacing");
      localStorage.removeItem("diary_text_color");
      localStorage.removeItem("diary_text_align");
      localStorage.removeItem("diary_font_weight");
    }
  };

  window.DiaryFontManager = DiaryFontManager;
})();
