(function () {
  "use strict";

  const FRAME_SIZE = 384;
  const POSES = Object.freeze({
    idle: { src: "assets/moo-pet/sprites/idle_hug.webp", frames: 16, fps: 8 },
    wave: { src: "assets/moo-pet/sprites/wave.webp", frames: 12, fps: 9 },
    happy: { src: "assets/moo-pet/sprites/happy_jump.webp", frames: 12, fps: 9 },
    encourage: { src: "assets/moo-pet/sprites/encourage.webp", frames: 12, fps: 8 }
  });
  const ACTION_MAP = Object.freeze({
    idle: "idle", calm: "idle", cuddle: "idle", cute: "idle", sleepy: "idle", sleep: "idle",
    wave: "wave", morning: "wave", goodnight: "wave", spoiled: "wave", petDog: "wave",
    happy: "happy", laugh: "happy", celebrate: "happy", jump: "happy",
    encourage: "encourage", waiting: "encourage", review: "encourage", working: "encourage",
    tilt: "encourage", surprised: "encourage", failed: "encourage", angry: "encourage",
    naughty: "happy", trouble: "happy", play: "happy", walk: "happy", right: "happy", left: "happy"
  });
  const KEYS = Object.freeze({
    enabled: "diary_pet_enabled",
    position: "diary_pet_position",
    size: "diary_pet_size",
    bubble: "diary_pet_bubble_enabled",
    reduceMotion: "diary_pet_reduce_motion",
    hidden: "diary_pet_hidden"
  });
  const DEFAULTS = Object.freeze({
    enabled: true,
    position: "br",
    size: 100,
    bubble: true,
    reduceMotion: false,
    hidden: false
  });

  const state = {
    root: null,
    canvas: null,
    context: null,
    bubble: null,
    menu: null,
    images: new Map(),
    pose: "idle",
    frame: 0,
    lastFrameAt: 0,
    raf: 0,
    actionTimer: 0,
    bubbleTimer: 0,
    tapTimer: 0,
    longPressTimer: 0,
    view: "home",
    paused: false,
    hiddenByUser: false,
    longPressed: false,
    settings: { ...DEFAULTS },
    cleanup: []
  };

  const $ = id => document.getElementById(id);
  const todayKey = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };

  function readSetting(name) {
    const raw = localStorage.getItem(KEYS[name]);
    if (raw == null) return DEFAULTS[name];
    if (typeof DEFAULTS[name] === "boolean") return raw === "true";
    if (typeof DEFAULTS[name] === "number") return Math.max(80, Math.min(125, Number(raw) || DEFAULTS[name]));
    return raw;
  }

  function saveSetting(name, value) {
    localStorage.setItem(KEYS[name], String(value));
  }

  function listen(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    state.cleanup.push(() => target.removeEventListener(type, handler, options));
  }

  function createUI() {
    $("mooDesktopPet")?.remove();
    const root = document.createElement("div");
    root.id = "mooDesktopPet";
    root.className = "moo-pet moo-pet--br";
    root.hidden = true;
    root.innerHTML = `
      <div class="moo-pet-bubble" id="mooPetBubble" role="status" aria-live="polite"></div>
      <button class="moo-pet-figure" id="mooPetFigure" type="button" aria-label="点击桌宠互动，双击打开聊天，长按打开菜单">
        <canvas id="mooPetCanvas" width="${FRAME_SIZE}" height="${FRAME_SIZE}" aria-hidden="true"></canvas>
      </button>
      <div class="moo-pet-menu" id="mooPetMenu" role="menu" aria-label="桌宠快捷菜单">
        <button type="button" data-moo-pose="wave">挥手</button>
        <button type="button" data-moo-pose="happy">开心一下</button>
        <button type="button" data-moo-action="chat">打开聊天</button>
        <button type="button" data-moo-action="friends">好友消息</button>
        <button type="button" data-moo-action="growth">小火伴等级</button>
        <button type="button" data-moo-action="hide">暂时隐藏</button>
      </div>`;
    document.body.appendChild(root);
    state.root = root;
    state.canvas = $("mooPetCanvas");
    state.context = state.canvas?.getContext("2d", { alpha: true }) || null;
    state.bubble = $("mooPetBubble");
    state.menu = $("mooPetMenu");
    if (state.context) {
      state.context.imageSmoothingEnabled = true;
      state.context.imageSmoothingQuality = "high";
    }
  }

  function loadPose(name) {
    const safe = POSES[name] ? name : "idle";
    if (state.images.has(safe)) return state.images.get(safe);
    const promise = new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = POSES[safe].src;
    });
    state.images.set(safe, promise);
    return promise;
  }

  function drawFrame() {
    const imagePromise = state.images.get(state.pose);
    if (!imagePromise || !state.context) return;
    imagePromise.then(image => {
      const config = POSES[state.pose] || POSES.idle;
      const frame = state.settings.reduceMotion ? 0 : state.frame % config.frames;
      state.context.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
      state.context.drawImage(
        image,
        frame * FRAME_SIZE,
        0,
        FRAME_SIZE,
        FRAME_SIZE,
        0,
        0,
        FRAME_SIZE,
        FRAME_SIZE
      );
      state.root?.classList.add("is-ready");
    }).catch(() => state.root?.classList.add("is-fallback"));
  }

  function animate(time) {
    if (!state.root) return;
    const config = POSES[state.pose] || POSES.idle;
    if (!state.paused && !state.settings.reduceMotion) {
      const frameDuration = 1000 / config.fps;
      if (!state.lastFrameAt || time - state.lastFrameAt >= frameDuration) {
        state.lastFrameAt = time;
        state.frame = (state.frame + 1) % config.frames;
        drawFrame();
      }
    }
    state.raf = requestAnimationFrame(animate);
  }

  function setPose(name, options = {}) {
    const safe = POSES[name] ? name : "idle";
    clearTimeout(state.actionTimer);
    state.pose = safe;
    state.frame = 0;
    state.lastFrameAt = 0;
    state.root?.setAttribute("data-moo-pose", safe);
    loadPose(safe).then(drawFrame).catch(() => {});
    if (options.text) PetManager.showBubble(options.text, options.bubbleDuration);
    if (options.duration && safe !== "idle") {
      state.actionTimer = window.setTimeout(() => setPose("idle"), options.duration);
    }
  }

  function canShow() {
    return Boolean(
      state.settings.enabled &&
      !state.hiddenByUser &&
      state.view !== "write" &&
      !document.body.classList.contains("pet-chat-open")
    );
  }

  function applyPosition() {
    if (!state.root) return;
    const position = ["br", "bl", "tr", "tl"].includes(state.settings.position) ? state.settings.position : "br";
    state.root.classList.remove("moo-pet--br", "moo-pet--bl", "moo-pet--tr", "moo-pet--tl");
    state.root.classList.add(`moo-pet--${position}`);
    state.root.style.setProperty("--moo-pet-scale", String(state.settings.size / 100));
  }

  function applyVisibility() {
    if (!state.root) return;
    if (canShow()) {
      state.root.hidden = false;
      requestAnimationFrame(() => state.root?.classList.add("is-visible"));
    } else {
      state.root.classList.remove("is-visible");
      window.setTimeout(() => {
        if (state.root && !canShow()) state.root.hidden = true;
      }, 220);
    }
  }

  function closeMenu() {
    state.menu?.classList.remove("is-open");
  }

  function openChat(options = {}) {
    setPose("encourage", { duration: 1800, text: "你可以直接说，我会结合前面的内容回答。" });
    window.dispatchEvent(new CustomEvent("shiguang:open-pet-chat", { detail: options }));
    return true;
  }

  function bindUI() {
    const figure = $("mooPetFigure");
    listen(figure, "pointerdown", event => {
      if (event.button !== undefined && event.button !== 0) return;
      state.longPressed = false;
      clearTimeout(state.longPressTimer);
      state.longPressTimer = window.setTimeout(() => {
        state.longPressed = true;
        state.menu?.classList.add("is-open");
        navigator.vibrate?.(20);
      }, 560);
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(type => {
      listen(figure, type, () => clearTimeout(state.longPressTimer));
    });
    listen(figure, "click", event => {
      event.stopPropagation();
      if (state.longPressed) {
        state.longPressed = false;
        return;
      }
      clearTimeout(state.tapTimer);
      state.tapTimer = window.setTimeout(() => {
        const interactions = [
          ["wave", "你好。"],
          ["happy", "今天也可以从一件小事开始写。"],
          ["encourage", "如果不知道怎么说，先写最真实的一句就行。"]
        ];
        const [pose, text] = interactions[Math.floor(Math.random() * interactions.length)];
        setPose(pose, { duration: 2100, text });
      }, 230);
    });
    listen(figure, "dblclick", event => {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(state.tapTimer);
      openChat();
    });
    listen(state.menu, "click", event => {
      const pose = event.target.closest("[data-moo-pose]")?.dataset.mooPose;
      const action = event.target.closest("[data-moo-action]")?.dataset.mooAction;
      if (pose) setPose(pose, { duration: 2200 });
      if (action === "chat") openChat();
      if (action === "friends") window.FriendConnect?.open?.();
      if (action === "growth") window.PetStreak?.open?.();
      if (action === "hide") PetManager.hide(true);
      closeMenu();
    });
    listen(document, "click", event => {
      if (!event.target.closest("#mooDesktopPet")) closeMenu();
    });
    listen(document, "dblclick", event => {
      if (!state.hiddenByUser || state.view === "write") return;
      if (event.target.closest("button,input,textarea,select,a,[contenteditable],.app-dialog,.utility-modal")) return;
      state.hiddenByUser = false;
      state.settings.hidden = false;
      saveSetting("hidden", false);
      applyVisibility();
      setPose("wave", { duration: 2100, text: "桌宠已重新显示。" });
      PetManager.renderSettingsUI();
    });
    listen(document, "visibilitychange", () => {
      if (document.hidden) PetManager.pause();
      else PetManager.resume();
    });
  }

  const PetManager = {
    init() {
      this.destroy();
      Object.keys(DEFAULTS).forEach(name => {
        state.settings[name] = readSetting(name);
      });
      state.hiddenByUser = Boolean(state.settings.hidden);
      createUI();
      window.setTimeout(() => window.PetStreak?.renderBadge?.(), 80);
      applyPosition();
      bindUI();
      loadPose("idle").then(() => {
        drawFrame();
        state.raf = requestAnimationFrame(animate);
      }).catch(() => {});
      state.view = document.querySelector(".view.active")?.id || "home";
      applyVisibility();
      this.renderSettingsUI();
      this.greetOnce();
      return this;
    },

    destroy() {
      clearTimeout(state.actionTimer);
      clearTimeout(state.bubbleTimer);
      clearTimeout(state.tapTimer);
      clearTimeout(state.longPressTimer);
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      state.cleanup.splice(0).forEach(remove => {
        try { remove(); } catch (_) {}
      });
      state.root?.remove();
      state.images.clear();
      state.root = state.canvas = state.context = state.bubble = state.menu = null;
    },

    show(force = false) {
      if (force) {
        state.settings.enabled = true;
        saveSetting("enabled", true);
        state.hiddenByUser = false;
        state.settings.hidden = false;
        saveSetting("hidden", false);
      }
      applyVisibility();
      return canShow();
    },

    hide(byUser = false) {
      if (byUser) {
        state.hiddenByUser = true;
        state.settings.hidden = true;
        saveSetting("hidden", true);
      }
      closeMenu();
      applyVisibility();
      this.renderSettingsUI();
    },

    playAction(action = "idle", options = {}) {
      if (!state.root || state.paused || state.view === "write") return false;
      const pose = ACTION_MAP[action] || "idle";
      this.show(false);
      setPose(pose, {
        text: options.silent ? "" : options.text,
        duration: options.duration || (pose === "idle" ? 0 : 2200),
        bubbleDuration: options.bubbleDuration
      });
      return true;
    },

    showBubble(text, duration) {
      if (!state.settings.bubble || !state.bubble || !text) return;
      clearTimeout(state.bubbleTimer);
      state.bubble.textContent = String(text).trim();
      state.bubble.classList.add("is-visible");
      state.bubbleTimer = window.setTimeout(() => state.bubble?.classList.remove("is-visible"), duration || 3200);
    },

    openChat,

    onViewChange(view) {
      state.view = view || "home";
      closeMenu();
      if (state.view === "reader") setPose("encourage", { duration: 1500 });
      else if (state.view !== "write") setPose("idle");
      applyVisibility();
    },

    enterEditorMode() {
      state.view = "write";
      applyVisibility();
    },

    leaveEditorMode() {
      state.view = "reader";
      applyVisibility();
      setPose("encourage", { duration: 1600 });
    },

    onTyping() {},

    setLongContent(value) {
      state.root?.classList.toggle("is-compact", Boolean(value));
    },

    pause() {
      state.paused = true;
      state.root?.classList.add("is-paused");
    },

    resume() {
      state.paused = false;
      state.root?.classList.remove("is-paused");
      applyVisibility();
      drawFrame();
    },

    ensureSafePosition() {
      applyPosition();
    },

    setPosition(position) {
      if (!["br", "bl", "tr", "tl"].includes(position)) position = "br";
      state.settings.position = position;
      saveSetting("position", position);
      applyPosition();
      this.renderSettingsUI();
    },

    setScale(size) {
      const safe = Math.max(80, Math.min(125, Number(size) || 100));
      state.settings.size = safe;
      saveSetting("size", safe);
      applyPosition();
      this.renderSettingsUI();
    },

    setSize(size) {
      this.setScale(size);
    },

    moveTo(position) {
      this.setPosition(position);
    },

    setSetting(name, value) {
      if (!["enabled", "bubble", "reduceMotion"].includes(name)) return;
      state.settings[name] = Boolean(value);
      saveSetting(name, state.settings[name]);
      if (name === "enabled" && value) {
        state.hiddenByUser = false;
        state.settings.hidden = false;
        saveSetting("hidden", false);
      }
      if (name === "reduceMotion") {
        state.frame = 0;
        drawFrame();
      }
      applyVisibility();
      this.renderSettingsUI();
    },

    resetSettings() {
      Object.entries(DEFAULTS).forEach(([name, value]) => {
        state.settings[name] = value;
        saveSetting(name, value);
      });
      state.hiddenByUser = false;
      applyPosition();
      setPose("idle");
      applyVisibility();
      this.renderSettingsUI();
      if (typeof window.toast === "function") window.toast("桌宠设置已恢复");
    },

    renderSettingsUI() {
      const enabled = $("petEnabledSetting");
      const bubble = $("petBubbleSetting");
      const motion = $("petReduceMotionSetting");
      const size = $("petSizeSetting");
      const position = $("petPositionSetting");
      if (enabled) enabled.checked = state.settings.enabled && !state.hiddenByUser;
      if (bubble) bubble.checked = state.settings.bubble;
      if (motion) motion.checked = state.settings.reduceMotion;
      if (size) size.value = String(state.settings.size);
      if (position) position.value = state.settings.position;
    },

    getSettings() {
      return { ...state.settings, hiddenByUser: state.hiddenByUser, view: state.view, pose: state.pose };
    },

    updateLevel(diaries = []) {
      const words = diaries.reduce((sum, diary) => sum + String(diary.contentText || diary.content || "").replace(/\s/g, "").length, 0);
      const level = Math.max(1, Math.min(20, 1 + Math.floor((diaries.length * 40 + words) / 900)));
      localStorage.setItem("diary_pet_shiguang_level", String(level));
      return level;
    },

    greetOnce() {
      const key = `diary_moo_pet_greet_${todayKey()}`;
      if (localStorage.getItem(key) || !state.settings.enabled || state.hiddenByUser) return;
      localStorage.setItem(key, "1");
      window.setTimeout(() => {
        if (state.view !== "write") this.playAction("wave", { text: "今天想记录什么？" });
      }, 650);
    },

    encourageForWordCount(count) {
      [100, 300, 500].forEach(threshold => {
        const key = `diary_moo_words_${todayKey()}_${threshold}`;
        if (count >= threshold && !localStorage.getItem(key)) {
          localStorage.setItem(key, "1");
          this.playAction("encourage", { text: `已经写了 ${threshold} 字，内容保存后可以继续慢慢整理。` });
        }
      });
    },

    celebrateSave() {
      state.view = "reader";
      applyVisibility();
      this.playAction("happy", { text: "日记已保存。" });
    }
  };

  window.PetManager = PetManager;
})();
