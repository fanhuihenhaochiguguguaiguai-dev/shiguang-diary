"use strict";

const KEY = "shiguang-no-login-v1";
const DRAFT = "shiguang-draft-v1";
const THEME_KEY = "shiguang-theme-v1";
const READER_THEME_KEY = "shiguang-reader-theme-v1";
const TRASH_KEY = "shiguang-trash-v1";
const NOTEBOOK_COVER_KEY = "shiguang-notebook-covers-v1";
const ASSET_DB = "shiguang-local-assets-v1";
const RECOVERY_KEY = "shiguang-recovery-snapshot-v1";

const moods = [
  "😀 很开心",
  "🙂 开心",
  "😌 平静",
  "😔 低落",
  "😣 焦虑"
];

const diaryFonts = window.DiaryFontManager?.fonts || [];

let diaries = [];
let currentId = null;
let chosenMood = "🙂 开心";
let shownDate = null;
let month = new Date();
let autosaveTimer = null;
let toastTimer = null;
let favoritesOnly = false;
let collectionScope = "all";
let searchFilter = "all";
let searchTimer = null;
let archiveRows = [];
let archiveWords = [];
let archiveShown = 0;
let archiveScroll = 0;
const archiveFilters = {
  mood: "searchMoodFilter", notebook: "searchNotebookFilter", month: "searchMonthFilter",
  from: "searchDateFrom", to: "searchDateTo", sort: "searchSort"
};
let draftStartedAt = null;
let lastConfirmedSignature = "";
let pendingAIAnalysis = null;
let editorDirty = false;
let trash = [];
let editorImageIds = [];
let editorImageUrls = [];
let savedEditorRange = null;
let favoriteFontsOnly = false;
let activeEditorFont = window.DiaryFontManager?.getRole("body") || "LXGW WenKai";
let readerDiaryId = null;
let readerReturnView = "home";
let readerUnlockedDiaryId = null;
let readerImageUrls = [];
let readerIsNewDraft = false;
let selectedInlineImageId = "";
let navigationHistoryReady = false;
let suppressHistoryWrite = false;
let nativeBackHandling = false;
let editorExitPromise = null;
let profileAvatarObjectUrl = "";

const $ = id => document.getElementById(id);

function getContentText() {
  const content = $("content");
  if (!content) return "";
  const clone = content.cloneNode(true);
  clone.querySelectorAll(".inline-image-delete").forEach(button => button.remove());
  clone.querySelectorAll("figure.inline-image-block").forEach(figure => {
    figure.replaceWith(document.createTextNode("\n"));
  });
  return String(clone.innerText || clone.textContent || "").replace(/\u00a0/g, " ");
}

function sanitizeEditorHTML(value) {
  const template = document.createElement("template");
  template.innerHTML = String(value || "");
  const allowed = new Set(["DIV", "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "SPAN", "FONT", "BLOCKQUOTE", "UL", "OL", "LI", "H2", "H3", "HR", "FIGURE", "IMG"]);
  [...template.content.querySelectorAll("*")].forEach(element => {
    if (!allowed.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      return;
    }
    [...element.attributes].forEach(attribute => {
      const name = attribute.name.toLowerCase();
      if (element.tagName === "FONT" && ["face", "color", "size"].includes(name)) return;
      if (element.tagName === "SPAN" && name === "style") {
        const safe = attribute.value
          .split(";")
          .map(rule => rule.trim())
          .filter(rule => /^(font-family|font-size|color|letter-spacing|line-height)\s*:/i.test(rule))
          .join(";");
        if (safe) element.setAttribute("style", safe);
        else element.removeAttribute("style");
        return;
      }
      if (element.tagName === "FIGURE" && name === "data-asset-id") return;
      if (element.tagName === "FIGURE" && name === "class") {
        element.setAttribute("class", "inline-image-block");
        return;
      }
      if (element.tagName === "IMG" && ["data-asset-id", "alt"].includes(name)) return;
      if (element.tagName === "IMG" && name === "class") {
        element.setAttribute("class", "diary-inline-image");
        return;
      }
      element.removeAttribute(attribute.name);
    });
    if (element.tagName === "IMG") {
      element.removeAttribute("src");
      element.setAttribute("draggable", "false");
      if (!element.getAttribute("alt")) element.setAttribute("alt", "日记图片");
    }
  });
  return template.innerHTML;
}

function getContentHTML() {
  const content = $("content");
  if (!content) return "";
  const clone = content.cloneNode(true);
  clone.querySelectorAll(".inline-image-delete").forEach(button => button.remove());
  clone.querySelectorAll("figure.inline-image-block").forEach(figure => {
    figure.classList.remove("is-selected");
    figure.removeAttribute("contenteditable");
  });
  clone.querySelectorAll("img[data-asset-id]").forEach(image => image.removeAttribute("src"));
  return sanitizeEditorHTML(clone.innerHTML);
}

function setContentText(value) {
  const content = $("content");
  if (content) content.textContent = String(value || "");
}

function setContentHTML(htmlValue, textFallback = "") {
  const content = $("content");
  if (!content) return;
  if (htmlValue) content.innerHTML = sanitizeEditorHTML(htmlValue);
  else setContentText(textFallback);
}

function safeParse(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

function getLocalProfilePreferences() {
  const profile = safeParse(localStorage.getItem("shiguang-profile-v1"), {});
  return profile && typeof profile === "object" ? profile : {};
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const monthValue = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${monthValue}-${day}`;
}

function formatDateTime(value) {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = number => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function diarySignature(diary = {}) {
  return JSON.stringify({
    title: diary.title || "",
    content: diary.content || "",
    contentHtml: diary.contentHtml || "",
    date: diary.date || "",
    weather: diary.weather || "",
    mood: diary.mood || "",
    tags: diary.tags || [],
    notebook: diary.notebook || ""
    ,
    location: diary.location || "",
    images: diary.images || [],
    format: diary.format || {}
  });
}

function makeId() {
  if (window.crypto && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return "diary-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function esc(value) {
  return String(value || "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  }[character]));
}

function normalizeDiaryTitle(value = "") {
  const title = String(value || "").trim();
  return title === "\u65e0\u9898\u65e5\u8bb0" ? "" : title;
}

function firstMeaningfulLine(value = "") {
  return String(value)
    .split(/\n+/)
    .map(line => line.trim())
    .find(Boolean) || "";
}

function diaryDisplayTitle(diary = {}, maxLength = 28) {
  const title = normalizeDiaryTitle(diary.title);
  if (title) return title;
  const line = firstMeaningfulLine(diary.content || "");
  if (line) return line.slice(0, maxLength) + (line.length > maxLength ? "…" : "");
  return diary.date ? niceDate(diary.date) : "";
}

function diaryDialogName(diary = {}) {
  return diaryDisplayTitle(diary, 18) || "这篇日记";
}

function highlightText(value, query) {
  const text = String(value || "");
  const words = (Array.isArray(query) ? query : [typeof query === "string" ? query.trim() : ""]).filter(Boolean);
  if (!words.length) return esc(text);
  const escaped = words.slice().sort((a,b) => b.length - a.length)
    .map(term => term.replace(/[.*+?${}()|[\]\\]/g, "\\$&"));
  const matcher = new RegExp("(" + escaped.join("|") + ")", "igu");
  return text.split(matcher).map((part,index) => index % 2
    ? `<mark class="search-mark">${esc(part)}</mark>`
    : esc(part)).join("");
}

function updateReaderTitle(diary = {}) {
  const element = $("readerTitle");
  if (!element) return;
  const title = normalizeDiaryTitle(diary.title);
  element.textContent = title;
  element.classList.toggle("hidden", !title);
}

function collectLocalSettings() {
  const settings = {};
  const ignoredLegacyLockKeys = new Set([
    "shiguang-app-lock-v1",
    "shiguang-gesture-lock-v1",
    "shiguang-gesture-lock-v1-length",
    "shiguang-biometric-id-v1",
    "shiguang-auto-lock-v1"
  ]);
  const sensitiveAIKeys = new Set([
    "shiguang-deepseek-direct-config-v1",
    "shiguang-deepseek-direct-session-v1",
    "shiguang-friend-messages-v1"
  ]);
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key || [KEY, DRAFT, TRASH_KEY].includes(key) || ignoredLegacyLockKeys.has(key) || sensitiveAIKeys.has(key)) continue;
    if (!(key.startsWith("diary_") || key.startsWith("shiguang-"))) continue;
    const raw = localStorage.getItem(key);
    if (/shiguang-pet-ai-config-v\d+/.test(key)) {
      const safe = safeParse(raw, {});
      if (safe && typeof safe === "object") {
        delete safe.apiKey;
        delete safe.accessKey;
        delete safe.authorization;
      }
      settings[key] = JSON.stringify(safe || {});
      continue;
    }
    settings[key] = raw;
  }
  return settings;
}

function normalizeDiary(diary = {}) {
  const { lockHash: _legacyLockHash, passwordHash: _legacyPasswordHash, ...legacySafeDiary } = diary || {};
  diary = legacySafeDiary;
  let tags = [];

  if (Array.isArray(diary.tags)) {
    tags = diary.tags;
  } else if (typeof diary.tags === "string") {
    tags = diary.tags.split(/[,，]/);
  }

  return {
    ...diary,
    id: diary.id || makeId(),
    title: normalizeDiaryTitle(diary.title),
    content: String(diary.content || ""),
    contentHtml: typeof diary.contentHtml === "string" ? diary.contentHtml : "",
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(diary.date || ""))
      ? diary.date
      : localDateKey(),
    weather: String(diary.weather || ""),
    mood: String(diary.mood || "🙂 开心"),
    tags: tags.map(tag => String(tag).trim()).filter(Boolean),
    notebook: String(diary.notebook || "生活日记"),
    location: String(diary.location || ""),
    images: Array.isArray(diary.images)
      ? diary.images.map(item => typeof item === "string"
        ? item
        : item?.id || item?.dataUrl || item?.url || "").filter(Boolean)
      : [],
    format: diary.format && typeof diary.format === "object" ? diary.format : {},
    isFavorite: Boolean(diary.isFavorite),
    isPinned: Boolean(diary.isPinned),
    editHistory: Array.isArray(diary.editHistory) ? diary.editHistory.filter(Boolean) : [],
    versions: Array.isArray(diary.versions)
      ? diary.versions.filter(item => item && typeof item === "object").slice(-10)
      : [],
    aiAnalysis: diary.aiAnalysis && typeof diary.aiAnalysis === "object"
      ? diary.aiAnalysis
      : null,
    confirmedAt: diary.confirmedAt || diary.createdAt || diary.startedAt || "",
    createdAt: diary.createdAt || diary.startedAt || diary.confirmedAt || "",
    updatedAt: diary.updatedAt || diary.confirmedAt || diary.createdAt || diary.startedAt || ""
  };
}

function persist() {
  try {
    if (window.StorageManager) {
      window.StorageManager.writeDiaries(diaries);
    } else {
      const next = JSON.stringify(diaries);
      const previous = localStorage.getItem(KEY);
      if (previous && previous !== next) localStorage.setItem(RECOVERY_KEY, previous);
      localStorage.setItem(KEY, next);
    }
    return true;
  } catch (error) {
    console.error("保存日记失败：", error);
    notify("日记未能写入，请检查本机存储空间");
    return false;
  }
}

async function migrateLegacyDiaryImages() {
  let changed = false;
  for (const diary of diaries) {
    const migrated = [];
    for (const image of diary.images || []) {
      if (/^data:image\//i.test(image)) {
        const blob = dataURLToBlob(image);
        if (blob) {
          const id = `diary-image-${makeId()}`;
          try {
            await putAsset(id, blob);
            migrated.push(id);
            changed = true;
            continue;
          } catch (error) {
            console.warn("旧图片迁移失败，保留原数据：", error);
          }
        }
      }
      migrated.push(image);
    }
    diary.images = migrated;
  }
  return changed;
}

function notify(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2200);
}

function niceDate(dateString) {
  if (!dateString) return "日期未知";

  const date = new Date(dateString + "T12:00:00");

  if (Number.isNaN(date.getTime())) {
    return dateString;
  }

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long"
  }).format(date);
}

function showView(id, options = {}) {
  const previousView = document.querySelector(".view.active")?.id || "home";
  if (previousView === "search" && id === "reader") archiveScroll = window.scrollY || 0;
  const returnToArchive = id === "search" && previousView === "reader";
  document.body.dataset.activeView = id;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", id === "write" ? "#0e261f" : "#f2f4ef");
  if (id !== "write") {
    document.body.classList.remove("focus-writing", "editor-tools-open");
    toggleFontPanel(false);
  }
  if (id !== "reader") document.body.classList.remove("reading-diary");
  if (id === "write") document.body.classList.add("focus-writing");
  if (id === "reader") document.body.classList.add("reading-diary");

  document.querySelectorAll(".view").forEach(view => {
    view.classList.toggle("active", view.id === id);
  });

  const activeNavView = id === "reader" && readerIsNewDraft ? "write" : id;
  document.querySelectorAll(".nav button").forEach(button => {
    button.classList.toggle("active", button.dataset.view === activeNavView);
  });

  if (id === "home") renderHome();
  if (id === "calendar") renderCalendar();
  if (id === "search") renderSearch({ preserve: returnToArchive });
  if (id === "settings") {
    updateThemeButton();
    renderTrash();
    window.PetManager?.renderSettingsUI();
  }

  window.PetManager?.onViewChange(id);
  window.scrollTo({
    top: returnToArchive ? archiveScroll : 0,
    behavior: returnToArchive || options.instant || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth"
  });
  window.dispatchEvent(new CustomEvent("shiguang:view-change", {
    detail: { view: id, previousView }
  }));

  if (navigationHistoryReady && !suppressHistoryWrite && !options.fromHistory && previousView !== id) {
    const method = options.replace ? "replaceState" : "pushState";
    history[method]({ view: id }, "", `#${id}`);
  }
}

function setupNavigationHistory() {
  if (navigationHistoryReady) return;
  navigationHistoryReady = true;
  history.replaceState({ view: "home" }, "", "#home");
  window.addEventListener("popstate", event => {
    const active = document.querySelector(".view.active")?.id || "home";
    if (active === "write") {
      requestNativeBack();
      return;
    }
    suppressHistoryWrite = true;
    try {
      if (active === "reader") {
        clearReaderImageUrls();
        readerDiaryId = null;
        readerUnlockedDiaryId = null;
        readerIsNewDraft = false;
        const target = ["home", "calendar", "search", "settings"].includes(readerReturnView)
          ? readerReturnView : "home";
        showView(target, { fromHistory: true, instant: true });
        history.replaceState({ view: target }, "", `#${target}`);
        return;
      }
      const target = ["home", "calendar", "search", "settings"].includes(event.state?.view)
        ? event.state.view : "home";
      showView(target, { fromHistory: true, instant: true });
    } finally {
      suppressHistoryWrite = false;
    }
  });
}

async function performNativeBackButton() {
  const active = document.querySelector(".view.active")?.id || "home";
  if (document.getElementById("aiWritingRoot")?.classList.contains("is-open")) {
    window.ShiguangWritingAssistant?.close?.();
    return true;
  }
  if (active === "write" && requestEditorStepBack(false)) return true;
  if (active !== "write" && window.ShiguangKeyboardViewport?.isOpen?.()) {
    window.ShiguangKeyboardViewport.dismiss?.();
    return true;
  }
  if (window.FriendConnect?.isOpen?.()) { (window.FriendConnect.back || window.FriendConnect.close)?.(); return true; }
  if (document.getElementById("petGrowthRoot") && !document.getElementById("petGrowthRoot").hidden) { window.PetStreak?.close?.(); return true; }
  if (window.PetChat?.isOpen?.()) { window.PetChat.close(); return true; }
  if (window.ProfileCenter?.isOpen?.()) { window.ProfileCenter.close(); return true; }
  if (active === "home") return false;
  if (nativeBackHandling) return true;
  nativeBackHandling = true;
  try {
    if (active === "write") {
      window.ShiguangKeyboardViewport?.dismiss?.();
      await exitEditorReliably("reader");
      return true;
    }
    suppressHistoryWrite = true;
    if (active === "reader") {
      clearReaderImageUrls();
      readerDiaryId = null;
      readerUnlockedDiaryId = null;
      readerIsNewDraft = false;
    }
    const target = active === "reader"
      && ["home", "calendar", "search", "settings"].includes(readerReturnView)
      ? readerReturnView : "home";
    showView(target, { fromHistory: true, instant: true });
    history.replaceState({ view: target }, "", `#${target}`);
    return true;
  } catch (error) {
    console.error("系统返回处理失败，已执行首页兜底：", error);
    showView("home", { fromHistory: true, instant: true });
    history.replaceState({ view: "home" }, "", "#home");
    return true;
  } finally {
    suppressHistoryWrite = false;
    nativeBackHandling = false;
  }
}

function requestNativeBack() {
  const active = document.querySelector(".view.active")?.id || "home";
  if (active === "write") {
    window.ShiguangKeyboardViewport?.dismiss?.();
    if (requestEditorStepBack(false)) return true;
    void performNativeBackButton();
    return true;
  }
  if (window.ShiguangKeyboardViewport?.isOpen?.()) {
    window.ShiguangKeyboardViewport.dismiss?.();
    return true;
  }
  if (window.FriendConnect?.isOpen?.()) { (window.FriendConnect.back || window.FriendConnect.close)?.(); return true; }
  if (document.getElementById("petGrowthRoot") && !document.getElementById("petGrowthRoot").hidden) { window.PetStreak?.close?.(); return true; }
  if (window.PetChat?.isOpen?.()) { window.PetChat.close(); return true; }
  if (window.ProfileCenter?.isOpen?.()) { window.ProfileCenter.close(); return true; }
  if (active === "home") return false;
  void performNativeBackButton();
  return true;
}

window.handleAndroidBackButton = requestNativeBack;
window.onAndroidBack = requestNativeBack;
window.androidBack = requestNativeBack;
["backbutton", "androidbackbutton", "nativeback"].forEach(type => {
  document.addEventListener(type, event => {
    const handled = requestNativeBack();
    if (handled) event.preventDefault?.();
  }, true);
});

async function leaveEditorForGlobalView(target) {
  return exitEditorReliably(target === "calendar" ? "calendar" : "home");
}

function markStarted() {
  /* 起笔和后续修改时间都不记录，只保留第一次完成保存的时间。 */
}

function syncFocusTitle() {
  /* 编辑页不再重复显示标题；标题只保留在输入框中。 */
}

function insertTitleIcon(icon) {
  const input = $("title");
  const value = input.value.trimStart();
  input.value = value.startsWith(icon) ? value : `${icon} ${value}`;
  markStarted();
  syncFocusTitle();
  autosave();
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);
}


function insertTextAtEditorSelection(text) {
  const area = $("content");
  if (!area) return false;
  area.focus();
  restoreEditorSelection();
  const selection = window.getSelection();
  let range;
  if (selection?.rangeCount && area.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    range = selection.getRangeAt(0);
  } else {
    range = document.createRange();
    range.selectNodeContents(area);
    range.collapse(false);
  }
  range.deleteContents();
  const node = document.createTextNode(String(text || ""));
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  savedEditorRange = range.cloneRange();
  return true;
}

function styleEditorSelection(styles = {}) {
  const area = $("content");
  if (!area) return false;
  area.focus();
  restoreEditorSelection();
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !area.contains(range.commonAncestorContainer)) return false;
  const span = document.createElement("span");
  Object.assign(span.style, styles);
  const fragment = range.extractContents();
  span.appendChild(fragment);
  range.insertNode(span);
  range.selectNodeContents(span);
  selection.removeAllRanges();
  selection.addRange(range);
  savedEditorRange = range.cloneRange();
  return true;
}

function insertWritingSticker() {
  const stickers = ["🌸", "✨", "🎀", "🌈", "🍓", "☁️", "💗", "🫧", "🍀", "🌙"];
  const sticker = stickers[Math.floor(Math.random() * stickers.length)];
  const area = $("content");
  area.focus();
  restoreEditorSelection();
  insertTextAtEditorSelection(sticker);
  markStarted();
  autosave();
}

function focusMoodPicker() {
  const index = Math.max(0, moods.indexOf(chosenMood));
  chosenMood = moods[(index + 1) % moods.length] || moods[0];
  renderMoods();
  autosave();
  notify(`心情已切换为：${chosenMood}`);
}

function cycleWeather() {
  const select = $("weather");
  if (!select) return;
  select.selectedIndex = (select.selectedIndex + 1) % select.options.length;
  autosave();
  notify(`天气：${select.value || "未记录"}`);
}


function enterFocusWriting() {
  document.body.classList.add("focus-writing");
  window.PetManager?.enterEditorMode();
  $("focusTime").textContent = currentId
    ? "返回或完成都会保存 · 首次完成时间不变"
    : "返回或完成都会保存";
}

function toggleFocusMode() {
  /* 深绿色编辑页本身就是专注模式，保留空函数兼容旧调用。 */
  $("content")?.focus();
}

function hasDiaryContent(data) {
  return Boolean(data && (String(data.title || "").trim() || String(data.content || "").trim() || data.images?.length));
}

function captureEditorExitSnapshot() {
  const data = getEditorData();
  const hasContent = hasDiaryContent(data);
  const draftSaved = hasContent && saveDraftNow(false, data);
  return { hasContent, draftSaved };
}

function setEditorExitBusy(busy) {
  ["eventNode016", "eventNode018", "editorHomeBtn", "editorCalendarBtn"].forEach(id => {
    const button = document.getElementById(id);
    if (!button) return;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  });
}

async function persistEditorForExit(snapshot) {
  if (!snapshot.hasContent) {
    if (!currentId) localStorage.removeItem(DRAFT);
    editorDirty = false;
    return { savedId: currentId || null, mayLeave: true };
  }
  try {
    if (await saveDiary(false)) return { savedId: currentId || null, mayLeave: true };
  } catch (error) {
    console.error("退出编辑时保存失败：", error);
  }
  if (snapshot.draftSaved) {
    editorDirty = false;
    notify("日记未写入，已保存为本地草稿");
    return { savedId: currentId || null, mayLeave: true };
  }
  notify("日记和草稿都未写入，内容仍在编辑器中");
  return { savedId: currentId || null, mayLeave: false };
}

async function routeAfterEditorExit(target, savedId) {
  window.PetManager?.leaveEditorMode();
  document.body.classList.remove("editor-tools-open", "focus-writing");
  toggleFontPanel(false);
  $("editorMoreTools")?.removeAttribute("open");

  if (target === "reader" && savedId && diaries.some(item => item.id === savedId)) {
    readerUnlockedDiaryId = savedId;
    readerDiaryId = savedId;
    await openDiaryViewer(savedId);
    return "reader";
  }

  if (target === "reader" && readerIsNewDraft) {
    await openNewDiaryScene();
    return "reader";
  }

  const safeTarget = target === "calendar" ? "calendar" : "home";
  currentId = null;
  showView(safeTarget, { fromHistory: true, instant: true });
  return safeTarget;
}

async function exitEditorReliably(target = "reader") {
  if (editorExitPromise) return editorExitPromise;
  editorExitPromise = (async () => {
    const previousSuppress = suppressHistoryWrite;
    suppressHistoryWrite = true;
    setEditorExitBusy(true);
    try {
      const activeElement = document.activeElement;
      if (activeElement && typeof activeElement.blur === "function") activeElement.blur();
      const snapshot = captureEditorExitSnapshot();
      const result = await persistEditorForExit(snapshot);
      if (!result.mayLeave) return false;
      const resultingView = await routeAfterEditorExit(target, result.savedId);
      history.replaceState({ view: resultingView }, "", `#${resultingView}`);
      return true;
    } catch (error) {
      console.error("退出编辑页发生异常：", error);
      notify("未能完成保存，请检查后重试");
      return false;
    } finally {
      setEditorExitBusy(false);
      suppressHistoryWrite = previousSuppress;
      editorExitPromise = null;
    }
  })();
  return editorExitPromise;
}

async function leaveEditorAndOpenReader() {
  return exitEditorReliably("reader");
}

async function exitFocusWriting() {
  return exitEditorReliably("reader");
}

async function confirmWriting() {
  return exitEditorReliably("reader");
}

function activateEditorToolControls() {
  const panel = $("editorMoreTools");
  if (!panel) return;
  panel.querySelectorAll("button, input, select, textarea").forEach(control => {
    control.disabled = false;
    control.removeAttribute("aria-disabled");
    control.tabIndex = 0;
  });
}

function showEditorTools() {
  captureEditorSelection();
  toggleFontPanel(false);
  const panel = $("editorMoreTools");
  if (panel) {
    panel.open = true;
    document.body.classList.add("editor-tools-open");
    activateEditorToolControls();
    requestAnimationFrame(activateEditorToolControls);
  }
}

function closeEditorTools() {
  toggleFontPanel(false);
  const panel = $("editorMoreTools");
  if (panel) panel.open = false;
  document.body.classList.remove("editor-tools-open");
  document.body.classList.add("focus-writing");
  window.setTimeout(() => $("content")?.focus(), 30);
  return true;
}

function requestEditorStepBack(exitWhenClear = true) {
  if ($("fontPanel")?.classList.contains("show")) {
    toggleFontPanel(false);
    return true;
  }
  if (document.body.classList.contains("editor-tools-open") || $("editorMoreTools")?.open) {
    closeEditorTools();
    return true;
  }
  if (exitWhenClear) {
    void exitFocusWriting();
    return true;
  }
  return false;
}

document.querySelectorAll(".nav button").forEach(button => {
  button.addEventListener("click", () => {
    const target = button.dataset.view;

    if (target === "write") {
      newDiary();
    } else {
      if ($("write").classList.contains("active")) {
        leaveEditorForGlobalView(target);
        return;
      }
      if (target === "search") collectionScope = "all";
      showView(target);
    }
  });
});

function getDiaryCover(diary) {
  const customCovers = safeParse(localStorage.getItem(NOTEBOOK_COVER_KEY), {});
  const custom = customCovers?.[diary.notebook || "生活日记"];
  if (custom) {
    const safeColor = value => /^#[0-9a-f]{3,8}$/i.test(String(value || "")) ? value : "#e99ab8";
    return {
      className: "cover-custom",
      icon: custom.icon || "🌷",
      name: diary.notebook || "生活日记",
      style: `background:linear-gradient(145deg,${safeColor(custom.colorA)},${safeColor(custom.colorB)})`
    };
  }
  const source = `${diary.title || ""} ${diary.content || ""} ${(diary.tags || []).join(" ")} ${diary.notebook || ""} ${diary.weather || ""}`;
  if (/学习|考试|复习|读书|课程|作业|知识/.test(source)) return { className: "cover-study", icon: "📚", name: "学习时光" };
  if (/旅行|风景|出发|城市|山|海|湖|公园/.test(source)) return { className: "cover-travel", icon: "🗺️", name: "远方风景" };
  if (/夜晚|星空|月亮|晚安|梦|睡觉/.test(source)) return { className: "cover-night", icon: "🌙", name: "静夜星光" };
  if (/下雨|雨天|难过|低落|焦虑|失望/.test(source) || String(diary.mood || "").includes("低落")) return { className: "cover-rain", icon: "🌧️", name: "雨后心情" };
  if (/开心|快乐|惊喜|庆祝|朋友|笑/.test(source) || String(diary.mood || "").includes("很开心")) return { className: "cover-happy", icon: "🌈", name: "彩虹心情" };
  if (/工作|计划|目标|完成|努力|成长/.test(source)) return { className: "cover-focus", icon: "✨", name: "闪光计划" };
  if (/夕阳|傍晚|黄昏|落日/.test(source)) return { className: "cover-sunset", icon: "🌇", name: "夕阳手记" };
  return { className: "cover-blossom", icon: "🌸", name: "花间日记" };
}

function diaryItem(diary, highlightQuery = "") {
  const text = String(diary.content || "")
    .replace(/\s+/g, " ")
    .trim();
  const preview = window.DiarySearch.snippet(text, Array.isArray(highlightQuery) ? highlightQuery : []);
  const cover = getDiaryCover(diary);

  const emoji = diary.mood
    ? esc(String(diary.mood).split(" ")[0])
    : "";

  const tagsHtml = (diary.tags || [])
    .map(tag => `<i class="tag">#${esc(tag)}</i>`)
    .join("");

  return `
    <article class="diary ${cover.className}">
      <div class="diary-cover" aria-hidden="true"${cover.style ? ` style="${cover.style}"` : ""}>
        <span>${esc(cover.icon)}</span>
        <small>${esc(cover.name)}</small>
      </div>
      <div
        class="diary-main"
        role="button"
        tabindex="0"
        data-action="open-diary"
        data-id="${esc(diary.id)}"
      >
        <h3>
          ${highlightText(diaryDisplayTitle(diary), highlightQuery)}
          ${emoji ? `<small>${emoji}</small>` : ""}
        </h3>
        <p>
          ${highlightText(preview, highlightQuery) || "（还没有正文）"}
        </p>
        <div class="meta">
          ${niceDate(diary.date)} · ${esc(diary.weather || "未记录天气")}
        </div>
        <div class="meta">首次完成：${formatDateTime(diary.confirmedAt || diary.createdAt)}</div>
        ${diary.updatedAt && diary.updatedAt !== (diary.confirmedAt || diary.createdAt)
          ? `<div class="meta">最近修改：${formatDateTime(diary.updatedAt)}</div>` : ""}
        <div class="notebook-label">${diary.isPinned ? "📌 " : ""}${esc(diary.notebook || "生活日记")}</div>
        ${tagsHtml}
        ${diary.aiAnalysis ? '<i class="tag">本地回顾已保存</i>' : ""}
      </div>
      <div class="diary-tools">
        <button class="icon-btn ${diary.isFavorite ? "active" : ""}" type="button" title="收藏" data-action="toggle-flag" data-id="${esc(diary.id)}" data-flag="isFavorite">${diary.isFavorite ? "★" : "☆"}</button>
        <button class="icon-btn ${diary.isPinned ? "active" : ""}" type="button" title="置顶" data-action="toggle-flag" data-id="${esc(diary.id)}" data-flag="isPinned">📌</button>
        ${(diary.versions || []).length ? `<button class="icon-btn" type="button" title="历史版本" data-action="show-versions" data-id="${esc(diary.id)}">🕘</button>` : ""}
        <button class="danger" type="button" data-action="remove-diary" data-id="${esc(diary.id)}">删除</button>
      </div>
    </article>
  `;
}


function clearEditorImageUrls() {
  editorImageUrls.forEach(url => URL.revokeObjectURL(url));
  editorImageUrls = [];
}

function collectInlineImageIds(container = $("content")) {
  if (!container) return [];
  return [...container.querySelectorAll("figure.inline-image-block[data-asset-id], img[data-asset-id]")]
    .map(element => element.dataset.assetId || element.querySelector?.("img[data-asset-id]")?.dataset.assetId || "")
    .filter((id, index, list) => id && list.indexOf(id) === index);
}

function deselectInlineImages() {
  document.querySelectorAll("figure.inline-image-block.is-selected").forEach(figure => figure.classList.remove("is-selected"));
  selectedInlineImageId = "";
}

function configureInlineImageFigure(figure, editable = false) {
  const id = figure.dataset.assetId || figure.querySelector("img[data-asset-id]")?.dataset.assetId || "";
  if (!id) return;
  figure.dataset.assetId = id;
  figure.className = "inline-image-block";
  figure.setAttribute("contenteditable", "false");
  let image = figure.querySelector("img");
  if (!image) {
    image = document.createElement("img");
    figure.prepend(image);
  }
  image.className = "diary-inline-image";
  image.dataset.assetId = id;
  image.alt = "日记图片";
  image.draggable = false;
  figure.querySelectorAll(".inline-image-delete").forEach(button => button.remove());
  if (!editable) return;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "inline-image-delete";
  remove.textContent = "删除图片";
  remove.setAttribute("aria-label", "删除这张图片");
  remove.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    removeInlineImage(id, figure);
  });
  figure.appendChild(remove);
  if (figure.dataset.inlineBound !== "1") {
    figure.dataset.inlineBound = "1";
    figure.addEventListener("click", event => {
      if (event.target.closest(".inline-image-delete")) return;
      event.preventDefault();
      deselectInlineImages();
      figure.classList.add("is-selected");
      selectedInlineImageId = id;
    });
  }
}

async function hydrateInlineImages(container, editable = false, urlBucket = []) {
  if (!container) return;
  const figures = [...container.querySelectorAll("figure.inline-image-block[data-asset-id]")];
  for (const figure of figures) {
    configureInlineImageFigure(figure, editable);
    const id = figure.dataset.assetId;
    const image = figure.querySelector("img[data-asset-id]");
    if (!id || !image || image.src.startsWith("blob:")) continue;
    try {
      const blob = await getAsset(id);
      if (!blob) {
        figure.classList.add("is-missing");
        continue;
      }
      const url = URL.createObjectURL(blob);
      urlBucket.push(url);
      image.src = url;
    } catch (error) {
      console.warn("读取内嵌图片失败：", error);
      figure.classList.add("is-missing");
    }
  }
}

function appendInlineImagePlaceholder(id, range = null) {
  const content = $("content");
  if (!content || !id) return null;
  const figure = document.createElement("figure");
  figure.className = "inline-image-block";
  figure.dataset.assetId = id;
  const image = document.createElement("img");
  image.className = "diary-inline-image";
  image.dataset.assetId = id;
  image.alt = "日记图片";
  image.draggable = false;
  figure.appendChild(image);
  configureInlineImageFigure(figure, true);

  const targetRange = range || savedEditorRange;
  if (targetRange && content.contains(targetRange.commonAncestorContainer)) {
    targetRange.deleteContents();
    targetRange.insertNode(figure);
    const spacer = document.createElement("p");
    spacer.innerHTML = "<br>";
    figure.after(spacer);
    const next = document.createRange();
    next.setStart(spacer, 0);
    next.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(next);
    savedEditorRange = next.cloneRange();
  } else {
    content.appendChild(figure);
    const spacer = document.createElement("p");
    spacer.innerHTML = "<br>";
    content.appendChild(spacer);
  }
  return figure;
}

async function hydrateEditorInlineImages() {
  const content = $("content");
  if (!content) return;
  clearEditorImageUrls();
  const existing = new Set(collectInlineImageIds(content));
  editorImageIds.forEach(id => {
    if (!existing.has(id)) appendInlineImagePlaceholder(id, null);
  });
  editorImageIds = collectInlineImageIds(content);
  await hydrateInlineImages(content, true, editorImageUrls);
}

async function removeInlineImage(id, figure = null) {
  const target = figure || $("content")?.querySelector(`figure.inline-image-block[data-asset-id="${CSS.escape(id)}"]`);
  target?.remove();
  editorImageIds = editorImageIds.filter(item => item !== id);
  selectedInlineImageId = "";
  autosave();
  notify("图片已从正文移除");
}

function clearReaderImageUrls() {
  readerImageUrls.forEach(url => URL.revokeObjectURL(url));
  readerImageUrls = [];
}

function diaryMoodIndex(mood) {
  const emoji = String(mood || "").trim().split(/\s+/)[0];
  const order = ["😀", "😌", "😔", "😣", "😍"];
  if (["😀", "🙂"].includes(emoji)) return 0;
  if (["😌"].includes(emoji)) return 1;
  if (["😔", "😭", "😢"].includes(emoji)) return 2;
  if (["😣", "😠", "😡"].includes(emoji)) return 3;
  if (["😍", "🥰", "❤️", "💗"].includes(emoji)) return 4;
  return 1;
}

async function renderReaderImages(diary) {
  const container = $("readerImages");
  if (!container) return;
  container.innerHTML = "";
  const ids = Array.isArray(diary.images) ? diary.images : [];
  const inlineIds = new Set(collectInlineImageIds($("readerContent")));
  const legacyIds = ids.filter(id => !inlineIds.has(id));
  $("readerImageCount").textContent = `图片 ${ids.length}`;
  if (!legacyIds.length) {
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  for (const id of legacyIds) {
    try {
      const blob = await getAsset(id);
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      readerImageUrls.push(url);
      const img = document.createElement("img");
      img.src = url;
      img.alt = "日记图片";
      img.loading = "lazy";
      container.appendChild(img);
    } catch (error) {
      console.warn("读取日记图片失败：", error);
    }
  }
}

async function openDiaryViewer(id) {
  const diary = diaries.find(item => item.id === id);
  if (!diary) {
    notify("没有找到这篇日记");
    return;
  }


  const currentView = document.querySelector(".view.active")?.id;
  if (currentView && !["reader", "write"].includes(currentView)) readerReturnView = currentView;
  clearReaderImageUrls();
  readerDiaryId = id;
  readerIsNewDraft = false;
  $("readerFavorite")?.classList.remove("hidden");

  const cover = getDiaryCover(diary);
  $("readerCoverIcon").textContent = cover.icon || "🌅";
  updateReaderTitle(diary);
  $("readerDate").textContent = niceDate(diary.date);
  $("readerMeta").textContent = [diary.weather || "未记录天气", diary.notebook || "生活日记", diary.location || ""].filter(Boolean).join(" · ");
  $("readerWeatherText").textContent = diary.weather || "天气";
  $("readerMoodText").textContent = String(diary.mood || "心情").replace(/^\S+\s*/, "") || "心情";
  $("readerFavorite").textContent = diary.isFavorite ? "♥" : "♡";
  $("readerFavorite").classList.toggle("active", Boolean(diary.isFavorite));

  const moodIcons = ["😊", "😌", "😢", "😠", "😍"];
  const activeMood = diaryMoodIndex(diary.mood);
  $("readerMoods").innerHTML = moodIcons.map((icon, index) => `<span class="${index === activeMood ? "active" : ""}">${icon}</span>`).join("");

  const content = $("readerContent");
  $("readerEmptyActions")?.classList.add("hidden");
  content.innerHTML = diary.contentHtml
    ? sanitizeEditorHTML(diary.contentHtml)
    : esc(diary.content || "（这篇日记还没有正文）").replace(/\n/g, "<br>");
  const format = diary.format || {};
  content.style.fontFamily = `"${format.family || window.DiaryFontManager?.getRole("body") || "LXGW WenKai"}", serif`;
  content.style.fontSize = `${Math.min(28, Math.max(17, Number(format.size || 20)))}px`;
  content.style.lineHeight = String(Math.min(2.5, Math.max(1.55, Number(format.lineHeight || 1.9))));
  content.style.letterSpacing = `${Math.min(4, Math.max(0, Number(format.letterSpacing || 1)))}px`;
  content.style.fontWeight = String(format.weight || 400);
  content.style.textAlign = format.align || "left";
  void hydrateInlineImages(content, false, readerImageUrls)
    .catch(error => console.warn("阅读页内嵌图片延迟加载失败：", error));

  const tags = Array.isArray(diary.tags) ? diary.tags : [];
  $("readerTags").innerHTML = tags.length
    ? tags.map(tag => `<span>#${esc(tag)}</span>`).join("")
    : '<span class="reader-empty-meta">暂无标签</span>';
  $("readerTagCount").textContent = `标签 ${tags.length}`;
  $("readerInfoSummary").textContent = `${String(diary.mood || "心情").replace(/^\S+\s*/, "") || "心情"} · ${diary.weather || "未记录天气"} · ${tags.length}个标签 · ${(diary.images || []).length}张图片`;
  void renderReaderImages(diary)
    .catch(error => console.warn("阅读页图片延迟加载失败：", error));
  window.PetManager?.setLongContent(String(diary.content || "").length > 650);
  showView("reader");
  updateReaderPager();
}

async function openNewDiaryScene() {
  const currentView = document.querySelector(".view.active")?.id;
  if (currentView && !["reader", "write"].includes(currentView)) readerReturnView = currentView;

  const draft = safeParse(localStorage.getItem(DRAFT), null);
  const hasDraft = draft && (
    String(draft.title || "").trim() ||
    String(draft.content || "").trim() ||
    String(draft.contentHtml || "").trim() ||
    (Array.isArray(draft.tags) && draft.tags.length) ||
    String(draft.weather || "").trim()
  );

  const preview = normalizeDiary(hasDraft ? {
    ...draft,
    id: "__new_draft_preview__",
    date: localDateKey(),
    title: String(draft.title || "").trim()
  } : {
    id: "__new_draft_preview__",
    title: "",
    content: "",
    date: localDateKey(),
    weather: "晴",
    mood: getLocalProfilePreferences().commonMood || "🙂 开心",
    tags: [],
    notebook: "生活日记",
    images: []
  });

  clearReaderImageUrls();
  readerDiaryId = null;
  readerUnlockedDiaryId = null;
  readerIsNewDraft = true;

  $("readerCoverIcon").textContent = "🌅";
  updateReaderTitle(preview);
  $("readerDate").textContent = niceDate(preview.date);
  $("readerMeta").textContent = [preview.weather || "晴", preview.notebook || "生活日记"].filter(Boolean).join(" · ");
  $("readerWeatherText").textContent = preview.weather || "天气";
  $("readerMoodText").textContent = String(preview.mood || "开心").replace(/^\S+\s*/, "") || "开心";
  $("readerFavorite")?.classList.add("hidden");

  const moodIcons = ["😊", "😌", "😢", "😠", "😍"];
  const activeMood = diaryMoodIndex(preview.mood);
  $("readerMoods").innerHTML = moodIcons.map((icon, index) => `<span class="${index === activeMood ? "active" : ""}">${icon}</span>`).join("");

  const content = $("readerContent");
  if (hasDraft && (preview.contentHtml || preview.content)) {
    $("readerEmptyActions")?.classList.add("hidden");
    content.innerHTML = preview.contentHtml
      ? sanitizeEditorHTML(preview.contentHtml)
      : esc(preview.content).replace(/\n/g, "<br>");
  } else {
    $("readerEmptyActions")?.classList.remove("hidden");
    content.innerHTML = `
      <p class="reader-new-placeholder">今天发生了什么呢……</p>
      <p class="reader-new-guide">先感受这一刻。点击右上角“编辑”，再进入深绿色专注写作状态。</p>
    `;
  }
  const format = preview.format || {};
  content.style.fontFamily = `"${format.family || window.DiaryFontManager?.getRole("body") || "LXGW WenKai"}", serif`;
  content.style.fontSize = `${Math.min(28, Math.max(17, Number(format.size || 20)))}px`;
  content.style.lineHeight = String(Math.min(2.5, Math.max(1.55, Number(format.lineHeight || 1.9))));
  content.style.letterSpacing = `${Math.min(4, Math.max(0, Number(format.letterSpacing || 1)))}px`;
  content.style.fontWeight = String(format.weight || 400);
  content.style.textAlign = format.align || "left";
  void hydrateInlineImages(content, false, readerImageUrls)
    .catch(error => console.warn("阅读页内嵌图片延迟加载失败：", error));

  const tags = Array.isArray(preview.tags) ? preview.tags : [];
  $("readerTags").innerHTML = tags.length
    ? tags.map(tag => `<span>#${esc(tag)}</span>`).join("")
    : '<span class="reader-empty-meta">暂无标签</span>';
  $("readerTagCount").textContent = `标签 ${tags.length}`;
  $("readerInfoSummary").textContent = `${String(preview.mood || "开心").replace(/^\S+\s*/, "") || "开心"} · ${preview.weather || "未记录天气"} · ${tags.length}个标签 · ${(preview.images || []).length}张图片`;
  void renderReaderImages(preview)
    .catch(error => console.warn("新日记预览图片延迟加载失败：", error));
  window.PetManager?.setLongContent(false);
  showView("reader");
  updateReaderPager();
  window.PetManager?.playAction("encourage", { text: "把今天发生的事情写下来吧。" });
}

function quickRecord() {
  startNewDiaryEditor();
  setTimeout(() => $("content")?.focus(), 80);
}

function closeDiaryViewer() {
  clearReaderImageUrls();
  readerDiaryId = null;
  readerUnlockedDiaryId = null;
  readerIsNewDraft = false;
  $("readerFavorite")?.classList.remove("hidden");
  const target = ["home", "calendar", "search", "settings"].includes(readerReturnView)
    ? readerReturnView : "home";
  showView(target);
}

function readerOrderedDiaries() {
  return [...diaries].sort((a, b) => {
    const dateOrder = String(a.date || "").localeCompare(String(b.date || ""));
    if (dateOrder !== 0) return dateOrder;
    return String(a.confirmedAt || a.createdAt || "").localeCompare(String(b.confirmedAt || b.createdAt || ""));
  });
}

function updateReaderPager() {
  const ordered = readerOrderedDiaries();
  const index = ordered.findIndex(item => item.id === readerDiaryId);
  const prev = $("readerPrevBtn");
  const next = $("readerNextBtn");
  const unavailable = readerIsNewDraft || index < 0;
  if (prev) prev.disabled = unavailable || index === 0;
  if (next) next.disabled = unavailable || index === ordered.length - 1;
}

async function openAdjacentDiary(direction) {
  if (readerIsNewDraft || !readerDiaryId) return;
  const ordered = readerOrderedDiaries();
  const index = ordered.findIndex(item => item.id === readerDiaryId);
  const target = ordered[index + Number(direction || 0)];
  if (target) await openDiaryViewer(target.id);
}

function editViewedDiary() {
  if (readerIsNewDraft) {
    clearReaderImageUrls();
    $("readerFavorite")?.classList.remove("hidden");
    startNewDiaryEditor();
    return;
  }
  if (!readerDiaryId) return;
  const id = readerDiaryId;
  clearReaderImageUrls();
  editDiary(id, readerUnlockedDiaryId === id);
}

function toggleReaderFavorite() {
  if (readerIsNewDraft || !readerDiaryId) return;
  const diary = diaries.find(item => item.id === readerDiaryId);
  if (!diary) return;
  diary.isFavorite = !diary.isFavorite;
  persist();
  $("readerFavorite").textContent = diary.isFavorite ? "♥" : "♡";
  $("readerFavorite").classList.toggle("active", diary.isFavorite);
  notify(diary.isFavorite ? "已收藏" : "已取消收藏");
}

function readerScrollToImages() {
  const inline = $("readerContent")?.querySelector("figure.inline-image-block");
  const target = inline || $("readerImages");
  if (!inline && !target?.children.length) {
    notify("这篇日记还没有图片");
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}

function readerScrollToTags() {
  const target = $("readerTags");
  if (!target?.children.length) {
    notify("这篇日记还没有标签");
    return;
  }
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}

function updateMooTodayCard(today = localDateKey()) {
  const now = new Date();
  const monthNames = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
  const weekNames = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const dayNode = $("mooTodayDay");
  const monthNode = $("mooTodayMonth");
  const weekNode = $("mooTodayWeek");
  const headlineNode = $("mooTodayHeadline");
  const subcopyNode = $("mooTodaySubcopy");
  if (dayNode) dayNode.textContent = String(now.getDate()).padStart(2, "0");
  if (monthNode) monthNode.textContent = monthNames[now.getMonth()];
  if (weekNode) weekNode.textContent = weekNames[now.getDay()];
  if (!headlineNode || !subcopyNode) return;
  const todayEntries = diaries.filter(diary => diary.date === today);
  if (!todayEntries.length) {
    headlineNode.textContent = "留一点时间，写给今天的自己。";
    subcopyNode.textContent = "把今天的天气、心情、遇见的人和闪过的念头轻轻记下来。";
    return;
  }
  const latest = [...todayEntries].sort((a, b) => String(b.updatedAt || b.confirmedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.confirmedAt || a.createdAt || "")))[0];
  headlineNode.textContent = `今天已经写下 ${todayEntries.length} 篇日记。`;
  const preview = String(latest.content || "").replace(/\s+/g, " ").trim();
  subcopyNode.textContent = preview ? `最近一篇：${preview.slice(0, 42)}${preview.length > 42 ? "…" : ""}` : "继续补充今天的感受，让这一页更完整。";
}

function renderHome() {
  const today = localDateKey();
  const sorted = [...diaries].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
    return String(b.confirmedAt || b.createdAt || "").localeCompare(String(a.confirmedAt || a.createdAt || ""));
  });

  $("todayText").textContent = niceDate(today);
  const monthCount = new Set(diaries.filter(diary => String(diary.date || "").slice(0, 7) === today.slice(0, 7)).map(diary => diary.date)).size;
  $("homeSummary").textContent = `共 ${diaries.length} 篇 · 本月 ${monthCount} 天 · 连续 ${getStreak()} 天`;

  const draft = safeParse(localStorage.getItem(DRAFT), null);
  const hasDraft = hasDiaryContent(draft);
  $("continueDraftCard")?.classList.toggle("hidden", !hasDraft);
  if (hasDraft && $("draftSavedText")) {
    $("draftPreviewTitle").textContent = diaryDisplayTitle(draft) || "未完成的日记";
    const label = draft.editingDiaryId ? "编辑草稿" : "新日记草稿";
    $("draftSavedText").textContent = draft.savedAt ? `${label} · ${formatDateTime(draft.savedAt)}` : label;
  }

  renderMonthlyInsights(today);
  renderDailyQuestion();
  renderMemoryCards();
  updateMooTodayCard(today);
  window.PetManager?.updateLevel(diaries);

  $("recentList").innerHTML = sorted.length
    ? sorted.slice(0, 3).map(diaryItem).join("")
    : `
      <div class="card empty">
        还没有日记。<br />
        点击右上角“写日记”，记录今天吧。
      </div>
    `;
}

function renderMonthlyInsights(today) {
  const monthly = diaries.filter(diary => String(diary.date || "").slice(0, 7) === today.slice(0, 7));
  const days = new Set(monthly.map(diary => diary.date)).size;
  const moodCount = {};
  monthly.forEach(diary => { moodCount[diary.mood] = (moodCount[diary.mood] || 0) + 1; });
  const topMood = Object.entries(moodCount).sort((a, b) => b[1] - a[1])[0];
  const words = monthly.reduce((sum, diary) => sum + String(diary.content || "").replace(/\s/g, "").length, 0);

  $("monthlySummary").textContent = monthly.length
    ? `本月记录了 ${monthly.length} 篇日记，在 ${days} 天里留下了 ${words} 个字。`
    : "这个月还没有日记。从今天开始留下第一条记录吧。";

  $("monthlyInsights").innerHTML = monthly.length
    ? `<div class="insight-pill">常见心情：${esc(topMood ? topMood[0] : "未记录")}</div><div class="insight-pill">写作天数：${days} 天</div>`
    : "";

  const moodEntries = Object.entries(moodCount).filter(([mood]) => mood && mood !== "未记录");
  const max = Math.max(1, ...moodEntries.map(([, count]) => count));
  $("moodTrend").innerHTML = moodEntries.length
    ? moodEntries.map(([mood, count]) => `
      <div class="mood-bar" title="${esc(mood)} ${count} 次">
        <i style="height:${Math.max(10, Math.round(count / max * 54))}px"></i>
        <span>${esc(mood.split(" ")[0])}<br>${count}</span>
      </div>`).join("")
    : '<span class="hint">本月还没有主动选择的心情记录。</span>';
}

const DAILY_QUESTIONS = [
  "今天有哪一个小瞬间值得记住？",
  "今天什么事情让你停下来想了一会儿？",
  "如果给今天取一个名字，会是什么？",
  "今天最想感谢的人或事是什么？",
  "明天想为自己做的一件小事是什么？",
  "今天学到或发现了什么？",
  "此刻最真实的感受是什么？"
];

function renderDailyQuestion() {
  const card = $("dailyQuestionText")?.closest(".quick-card");
  if (!card) return;
  const key = `diary_daily_question_closed_${localDateKey()}`;
  card.classList.toggle("hidden", localStorage.getItem(key) === "1");
  const seed = Number(localDateKey().replaceAll("-", "")) || 0;
  $("dailyQuestionText").textContent = DAILY_QUESTIONS[seed % DAILY_QUESTIONS.length];
}

function closeDailyQuestion() {
  localStorage.setItem(`diary_daily_question_closed_${localDateKey()}`, "1");
  renderDailyQuestion();
}

function useDailyQuestion() {
  const question = $("dailyQuestionText")?.textContent || DAILY_QUESTIONS[0];
  const draft = safeParse(localStorage.getItem(DRAFT), {}) || {};
  if (!String(draft.content || "").trim()) {
    draft.content = `${question}\n\n`;
    draft.contentHtml = "";
    draft.date = localDateKey();
    localStorage.setItem(DRAFT, JSON.stringify(draft));
  }
  openNewDiaryScene();
}

function dateMonthsAgo(monthsBack) {
  const source = new Date();
  const day = source.getDate();
  source.setDate(1);
  source.setMonth(source.getMonth() - monthsBack);
  source.setDate(Math.min(day, new Date(source.getFullYear(), source.getMonth() + 1, 0).getDate()));
  return localDateKey(source);
}

function renderMemoryCards() {
  const container = $("memoryCards");
  if (!container) return;
  const memories = [
    { label: "一年前的今天", date: dateMonthsAgo(12) },
    { label: "三个月前的今天", date: dateMonthsAgo(3) }
  ].map(memory => ({ ...memory, entries: diaries.filter(diary => diary.date === memory.date) }));
  container.innerHTML = memories.map(memory => memory.entries.length
    ? `<button class="memory-item" type="button" data-action="open-diary" data-id="${esc(memory.entries[0].id)}"><b>${memory.label}</b><span>${esc(diaryDisplayTitle(memory.entries[0]))}</span></button>`
    : `<div class="memory-item"><b>${memory.label}</b><span>这一天还没有记录</span></div>`).join("");
}

function randomMemory() {
  if (!diaries.length) {
    notify("还没有可翻阅的日记");
    return;
  }
  const diary = diaries[Math.floor(Math.random() * diaries.length)];
  $("memoryText").textContent = `${niceDate(diary.date)} · ${diaryDisplayTitle(diary, 24)}`;
  openDiaryViewer(diary.id);
}

function continueDraft() {
  const draft = safeParse(localStorage.getItem(DRAFT), null);
  if (!hasDiaryContent(draft)) {
    notify("目前没有未完成草稿");
    return;
  }
  newDiary();
}

function openDiaryCollection(scope = "all") {
  collectionScope = scope;
  searchFilter = scope === "favorite" ? "favorite" : scope === "pinned" ? "pinned" : "all";
  clearSearch({ keepScope: true, render: false, focus: false });
  syncSearchFilterButtons?.();
  showView("search");
  window.setTimeout(() => $("query")?.focus(), 80);
}

function getStreak() {
  const recordedDays = new Set(
    diaries.map(diary => diary.date).filter(Boolean)
  );

  if (!recordedDays.size) return 0;

  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);

  if (!recordedDays.has(localDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let count = 0;

  while (recordedDays.has(localDateKey(cursor))) {
    count++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return count;
}

function renderMoods() {
  $("moods").innerHTML = moods.map((mood, index) => {
    const selected = mood === chosenMood ? "selected" : "";

    return `
      <button
        type="button"
        class="mood ${selected}"
        data-mood-index="${index}"
      >
        ${esc(mood)}
      </button>
    `;
  }).join("");

  $("moods").querySelectorAll("[data-mood-index]").forEach(button => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.moodIndex);
      chosenMood = moods[index] || moods[1];
      renderMoods();
      autosave();
    });
  });
}

function getEditorData() {
  const tags = $("tags").value
    .split(/[,，]/)
    .map(tag => tag.trim())
    .filter(Boolean);

  editorImageIds = collectInlineImageIds($("content"));
  return {
    title: normalizeDiaryTitle($("title").value),
    content: getContentText(),
    contentHtml: getContentHTML(),
    date: $("date").value || localDateKey(),
    weather: $("weather").value,
    mood: chosenMood,
    tags,
    notebook: $("notebook").value || "生活日记",
    location: $("location")?.value.trim() || "",
    images: [...editorImageIds],
    format: {
      family: activeEditorFont,
      size: Number($("fontSize")?.value || 20),
      letterSpacing: Number($("letterSpacing")?.value || 1),
      lineHeight: Number($("lineHeight")?.value || 1.9),
      color: $("textColor")?.value || "#4f4245",
      weight: Number($("fontWeight")?.value || 400),
      align: $("textAlign")?.value || "left"
    }
  };
}

function fillEditor(data = {}) {
  $("title").value = normalizeDiaryTitle(data.title);
  setContentHTML(data.contentHtml, data.content || "");
  $("date").value = data.date || localDateKey();
  $("weather").value = data.weather || "";
  $("tags").value = Array.isArray(data.tags)
    ? data.tags.join(", ")
    : "";
  $("notebook").value = data.notebook || "生活日记";
  if ($("location")) $("location").value = data.location || "";
  editorImageIds = Array.isArray(data.images) ? [...data.images] : [];
  const format = data.format && typeof data.format === "object" ? data.format : {};
  activeEditorFont = diaryFonts.some(font => font.family === format.family)
    ? format.family
    : window.DiaryFontManager?.getRole("body") || "LXGW WenKai";
  if ($("fontSize")) $("fontSize").value = format.size || localStorage.getItem("diary_font_size") || 20;
  if ($("letterSpacing")) $("letterSpacing").value = format.letterSpacing ?? localStorage.getItem("diary_letter_spacing") ?? 1;
  if ($("lineHeight")) $("lineHeight").value = format.lineHeight || localStorage.getItem("diary_line_height") || 1.9;
  if ($("textColor")) $("textColor").value = format.color || localStorage.getItem("diary_text_color") || "#4f4245";
  if ($("fontWeight")) $("fontWeight").value = String(format.weight || localStorage.getItem("diary_font_weight") || 400);
  if ($("textAlign")) $("textAlign").value = format.align || localStorage.getItem("diary_text_align") || "left";
  draftStartedAt = null;

  chosenMood = data.mood || "🙂 开心";

  renderMoods();
  updateWordCount();
  updateFlagButtons(data);
  syncFocusTitle();
  applyEditorFormat();
  hydrateEditorInlineImages();
  pendingAIAnalysis = null;
  if (data.aiAnalysis) renderAIAnalysis(data.aiAnalysis, true);
  else $("aiPanel").classList.remove("show");
}

function updateFlagButtons(data = {}) {
  const favorite = Boolean(data.isFavorite);
  const pinned = Boolean(data.isPinned);
  $("favoriteBtn").textContent = favorite ? "★ 已收藏" : "☆ 收藏";
  $("pinBtn").textContent = pinned ? "取消置顶" : "置顶";
  $("favoriteBtn").classList.toggle("active", favorite);
  $("pinBtn").classList.toggle("active", pinned);
}

function useTemplate(type) {
  if (getContentText().trim()) {
    notify("正文已有内容，模板不会覆盖它");
    return;
  }
  const templates = {
    three: "今天发生了什么？\n\n我此刻最真实的感受是？\n\n明天我想做的一件小事是？",
    gratitude: "今天值得感谢的三件小事：\n1. \n2. \n3. \n\n我想对自己说：",
    review: "今天完成了什么？\n\n哪里做得不够好？\n\n我学到了什么？\n\n下一次准备怎样做？"
  };
  setContentText(templates[type] || "");
  autosave();
  $("content").focus();
}

function buildLocalAIAnalysis(data) {
  const content = String(data.content || "").trim();
  const compact = content.replace(/\s+/g, " ");
  const sentences = (content.match(/[^。！？!?]+[。！？!?]?/g) || [])
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length >= 6);
  const summaryParts = sentences.length
    ? sentences.slice(0, 3)
    : [compact.slice(0, 140)];

  const topics = ["学习", "工作", "朋友", "家人", "计划", "成长", "反思", "旅行", "阅读", "开心", "改变", "休息"];
  const keywords = [...new Set([
    ...(data.tags || []),
    ...topics.filter(word => content.includes(word))
  ])].slice(0, 6);

  const themes = topics.filter(word => content.includes(word)).slice(0, 4);
  const questions = [];
  if (/因为|所以/.test(content)) questions.push("这件事中，哪些原因最值得以后留意？");
  if (/明天|计划|准备/.test(content)) questions.push("下一步最容易开始的小行动是什么？");
  if (/朋友|家人|同学/.test(content)) questions.push("这段相处里，你最想记住的细节是什么？");
  if (!questions.length) questions.push("如果过一段时间再读这篇日记，你希望记住什么？");
  questions.push("今天还有哪一个细节没有写下来？");

  return {
    summary: summaryParts.join(" ").slice(0, 360),
    mood: data.mood || "未记录",
    keywords: keywords.length ? keywords : ["日常记录"],
    themes: themes.length ? themes : ["日常"],
    questions: questions.slice(0, 3),
    generatedAt: new Date().toISOString()
  };
}

function renderAIAnalysis(result, saved = false) {
  if (!result) return;
  $("aiPanel").classList.add("show");
  $("aiContent").innerHTML = `
    <div class="ai-section"><b>记录线索</b><p>${esc(result.summary || "暂无整理内容")}</p></div>
    <div class="ai-section"><b>主题</b><p>${esc((result.themes || ["日常"]).join("、"))}</p></div>
    <div class="ai-section"><b>关键词与主动记录的心情</b><p>${esc((result.keywords || []).join("、"))} · ${esc(result.mood || "未记录")}</p></div>
    <div class="ai-section"><b>可继续思考的问题</b><p>${esc((result.questions || ["今天还有什么值得记住？"]).join("；"))}</p></div>
    ${saved ? `<div class="hint">分析已保存 · ${formatDateTime(result.savedAt || result.generatedAt)}</div>` : ""}
  `;
  $("aiActions").classList.toggle("hidden", saved);
  setTimeout(() => $("aiPanel").scrollIntoView({ behavior: "smooth", block: "center" }), 30);
}

function runLocalAI() {
  const data = getEditorData();
  if (String(data.content || "").trim().length < 10) {
    notify("正文至少写 10 个字后再进行总结");
    return;
  }
  document.body.classList.remove("focus-writing");
  window.PetManager?.onViewChange("write");
  pendingAIAnalysis = buildLocalAIAnalysis(data);
  renderAIAnalysis(pendingAIAnalysis, false);
}

async function saveAIAnalysis() {
  if (!pendingAIAnalysis) return;
  if (!currentId || editorDirty) {
    if (!await saveDiary(false)) return;
  }
  const index = diaries.findIndex(diary => diary.id === currentId);
  if (index === -1) return;
  diaries[index].aiAnalysis = {
    ...pendingAIAnalysis,
    savedAt: new Date().toISOString()
  };
  diaries[index].metadataUpdatedAt = new Date().toISOString();
  if (!persist()) return;
  pendingAIAnalysis = null;
  renderAIAnalysis(diaries[index].aiAnalysis, true);
  notify("本地写作回顾已保存，原文保持不变");
}

function discardAIAnalysis() {
  pendingAIAnalysis = null;
  $("aiPanel").classList.remove("show");
  notify("本次分析未保存，原文保持不变");
}

function updateWordCount() {
  const content = getContentText();
  const characterCount = content.replace(/\s/g, "").length;
  const paragraphCount = content.trim()
    ? content.trim().split(/\n+/).filter(Boolean).length
    : 0;
  const counter = $("wordCount");
  if (counter) {
    counter.textContent = `${characterCount} 字`;
    counter.title = `当前日记共 ${characterCount} 字，${paragraphCount} 段`;
  }
  window.PetManager?.encourageForWordCount(characterCount);
}

function newDiary() {
  openNewDiaryScene();
}

function startNewDiaryEditor() {
  currentId = null;
  lastConfirmedSignature = "";

  const draft = safeParse(localStorage.getItem(DRAFT), null);
  const hasDraft = hasDiaryContent(draft);
  const draftDiary = hasDraft && draft.editingDiaryId
    ? diaries.find(item => item.id === draft.editingDiaryId)
    : null;
  if (draftDiary) {
    currentId = draftDiary.id;
    lastConfirmedSignature = diarySignature(draftDiary);
  }

  fillEditor(hasDraft ? { ...(draftDiary || {}), ...draft, date: draftDiary?.date || localDateKey() } : {
    title: "",
    content: "",
    date: localDateKey(),
    weather: "",
    mood: getLocalProfilePreferences().commonMood || "🙂 开心",
    tags: [],
    notebook: "生活日记",
    startedAt: null
  });

  $("editorHeading").textContent = hasDraft
    ? (draftDiary ? "继续修改日记" : "继续未完成的日记")
    : "写一篇日记";

  $("saveState").textContent = hasDraft
    ? "已恢复旧草稿 · 返回或完成都会保存"
    : "返回或完成都会保存";

  editorDirty = Boolean(hasDraft);

  $("deleteBtn").classList.toggle("hidden", !draftDiary);
  showView("write");

  setTimeout(() => {
    if (!$("title").value) {
      $("title").focus();
    } else {
      $("content").focus();
    }
  }, 50);
}

async function editDiary(id, skipLock = false) {
  readerIsNewDraft = false;
  const diary = diaries.find(item => item.id === id);

  if (!diary) {
    notify("没有找到这篇日记");
    return;
  }


  currentId = id;
  fillEditor(diary);
  lastConfirmedSignature = diarySignature(diary);

  $("editorHeading").textContent = "编辑日记";
  $("saveState").textContent = "返回或完成都会保存 · 首次完成时间不变";
  $("deleteBtn").classList.remove("hidden");
  editorDirty = false;

  showView("write");

  setTimeout(() => {
    $("content").focus();
  }, 50);
}

function autosave() {
  updateWordCount();
  window.PetManager?.onTyping();
  editorDirty = true;
  $("saveState").textContent = "有未保存修改";
  $("focusTime").textContent = "返回或完成都会保存";
  if (autosaveTimer) return;
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    saveDraftNow(true);
  }, 1200);
}

function saveDraftNow(showStatus = true, editorData = getEditorData()) {
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  const draft = { ...editorData, editingDiaryId: currentId || "", savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(DRAFT, JSON.stringify(draft));
    if (showStatus) {
      const status = `草稿已保存 · ${formatDateTime(draft.savedAt)}`;
      $("saveState").textContent = status;
      $("focusTime").textContent = status;
    }
    return true;
  } catch (error) {
    console.error("草稿保存失败：", error);
    $("saveState").textContent = "保存失败，请导出备份或清理本机空间";
    $("focusTime").textContent = "草稿保存失败";
    notify("草稿保存失败：本机存储空间可能已满");
    return false;
  }
}

async function saveDiary(goHome = true) {
  clearTimeout(autosaveTimer);

  autosaveTimer = null;
  const data = getEditorData();
  const today = localDateKey();

  if (!hasDiaryContent(data)) {
    notify("请先写下一些内容");
    $("content").focus();
    return false;
  }

  const now = new Date().toISOString();
  const previousList = diaries.slice();
  const previousId = currentId;

  if (currentId) {
    const index = diaries.findIndex(diary => diary.id === currentId);

    if (index !== -1) {
      const previous = diaries[index];
      data.date = previous.date || today;
      const changedSinceConfirmation =
        diarySignature(data) !== lastConfirmedSignature
;
      if (!changedSinceConfirmation) {
        localStorage.removeItem(DRAFT);
        editorDirty = false;
        $("saveState").textContent = "内容没有变化 · 首次完成时间不变";
        $("focusTime").textContent = "没有修改 · 首次完成时间不变";
        notify("内容没有修改，首次完成时间保持不变");
        if (goHome) {
          currentId = null;
          showView("home");
        }
        return true;
      }
      const firstCompletedAt = previous.confirmedAt || previous.createdAt || now;
      diaries[index] = {
        ...previous,
        ...data,
        editHistory: [...(previous.editHistory || []), now],
        versions: [
          ...(previous.versions || []),
          {
            title: previous.title,
            content: previous.content,
            contentHtml: previous.contentHtml,
            mood: previous.mood,
            weather: previous.weather,
            tags: previous.tags,
            notebook: previous.notebook,
            location: previous.location,
            images: previous.images,
            format: previous.format,
            savedAt: previous.updatedAt || previous.confirmedAt || previous.createdAt
          }
        ].slice(-10),
        confirmedAt: firstCompletedAt,
        createdAt: previous.createdAt || firstCompletedAt,
        updatedAt: now
      };
    } else {
      data.date = today;
      diaries.push({
        id: currentId,
        ...data,
        confirmedAt: now,
        createdAt: now,
        updatedAt: now
      });
    }
  } else {
    data.date = today;
    const newEntry = {
      id: makeId(),
      ...data,
      isFavorite: false,
      isPinned: false,
      editHistory: [],
      confirmedAt: now,
      createdAt: now,
      updatedAt: now
    };

    diaries.push(newEntry);
    currentId = newEntry.id;
  }

  if (!persist()) {
    diaries = previousList;
    currentId = previousId;
    saveDraftNow(false, data);
    $("saveState").textContent = "日记未保存";
    return false;
  }

  localStorage.removeItem(DRAFT);
  const confirmedDiary = diaries.find(diary => diary.id === currentId);
  if (confirmedDiary) {
    lastConfirmedSignature = diarySignature(confirmedDiary);
    draftStartedAt = null;
  }
  $("saveState").textContent = "日记已保存";
  $("focusTime").textContent = `首次完成 · ${formatDateTime(confirmedDiary?.confirmedAt || now)}`;
  $("deleteBtn").classList.remove("hidden");
  editorDirty = false;
  notify(confirmedDiary?.confirmedAt === now ? "日记已保存，已记录首次完成时间" : "修改已保存，首次完成时间不变");
  window.PetManager?.celebrateSave(confirmedDiary?.mood || data.mood);
  window.PetStreak?.record?.("diary");

  if (goHome) {
    currentId = null;
    showView("home");
  }
  return true;
}

async function cancelEdit() {
  await leaveEditorAndOpenReader(true);
}

function closeVersionsPage() {
  document.getElementById("versionsPage")?.remove();
}

function versionDifferenceSummary(older = {}, newer = {}) {
  const oldText = String(older.content || "");
  const newText = String(newer.content || "");
  const delta = newText.replace(/\s/g, "").length - oldText.replace(/\s/g, "").length;
  const parts = [];
  if (delta > 0) parts.push(`新增约 ${delta} 字`);
  if (delta < 0) parts.push(`减少约 ${Math.abs(delta)} 字`);
  if (String(older.title || "") !== String(newer.title || "")) parts.push("修改了标题");
  const imageDelta = (newer.images?.length || 0) - (older.images?.length || 0);
  if (imageDelta > 0) parts.push(`增加 ${imageDelta} 张图片`);
  if (imageDelta < 0) parts.push(`移除 ${Math.abs(imageDelta)} 张图片`);
  return parts.length ? parts.join(" · ") : "内容变化较小";
}

function showDiaryVersions(id = currentId) {
  const diary = diaries.find(item => item.id === id);
  const versions = diary?.versions || [];
  closeVersionsPage();
  const page = document.createElement("div");
  page.id = "versionsPage";
  page.className = "versions-page";
  page.innerHTML = `
    <div class="versions-card">
      <div class="section-title" style="margin:0">
        <div><h2>历史版本</h2><p class="hint">每篇最多保留最近 10 个编辑版本</p></div>
        <button class="ghost" type="button" data-action="close-versions">关闭</button>
      </div>
      <div class="versions-list">
        ${versions.length ? [...versions].reverse().map((version, reverseIndex) => {
          const index = versions.length - 1 - reverseIndex;
          const text = String(version.content || "").replace(/\s+/g, " ").slice(0, 160);
          const newer = index === versions.length - 1 ? diary : versions[index + 1];
          const diff = versionDifferenceSummary(version, newer);
          return `<article class="version-item">
            <b>${esc(diaryDisplayTitle({ ...version, date: diary.date }))}</b>
            <span>${formatDateTime(version.savedAt)}</span>
            <div class="version-diff">${esc(diff)}</div>
            <p>${esc(text || "（空白正文）")}</p>
            <button class="ghost" type="button" data-action="restore-version" data-id="${esc(diary.id)}" data-index="${index}">恢复到编辑器</button>
          </article>`;
        }).join("") : '<p class="empty">这篇日记还没有历史版本。首次修改并保存后会在这里出现。</p>'}
      </div>
    </div>`;
  document.body.appendChild(page);
}

function restoreDiaryVersion(id, index) {
  const diary = diaries.find(item => item.id === id);
  const version = diary?.versions?.[index];
  if (!version) return notify("历史版本不存在");
  currentId = id;
  fillEditor({ ...diary, ...version });
  lastConfirmedSignature = diarySignature(diary);
  editorDirty = true;
  closeVersionsPage();
  showView("write");
  $("saveState").textContent = "已载入历史版本，点击保存后才会覆盖当前内容";
  setTimeout(() => $("content")?.focus(), 80);
}

async function removeCurrent() {
  if (!currentId) return;

  const diary = diaries.find(item => item.id === currentId);
  const title = diaryDialogName(diary);

  if (!await AppDialog.confirm(`确定将《${title}》移入回收站吗？7 天内可恢复。`, { title: "移入回收站", confirmText: "移入", danger: true })) return;

  trash.push({ ...diary, deletedAt: new Date().toISOString() });
  diaries = diaries.filter(item => item.id !== currentId);

  if (!persist()) return;
  persistTrash();

  localStorage.removeItem(DRAFT);
  currentId = null;
  notify("日记已移入回收站，可在 7 天内恢复");
  showView("home");
}

async function removeDiary(id) {
  const diary = diaries.find(item => item.id === id);

  if (!diary) return;

  const title = diaryDialogName(diary);

  if (!await AppDialog.confirm(`确定将《${title}》移入回收站吗？`, { title: "移入回收站", confirmText: "移入", danger: true })) return;

  trash.push({ ...diary, deletedAt: new Date().toISOString() });
  diaries = diaries.filter(item => item.id !== id);

  if (!persist()) return;
  persistTrash();
  notify("日记已移入回收站");

  const activeView = document.querySelector(".view.active")?.id;

  if (activeView === "calendar") {
    renderCalendar();

    if (shownDate) {
      showDay(shownDate);
    }
  } else if (activeView === "search") {
    renderSearch();
  } else {
    renderHome();
  }
}

function toggleFlag(id, field) {
  const index = diaries.findIndex(diary => diary.id === id);
  if (index === -1) return;
  diaries[index][field] = !diaries[index][field];
  diaries[index].metadataUpdatedAt = new Date().toISOString();
  if (!persist()) return;
  notify(field === "isFavorite" ? (diaries[index][field] ? "已收藏" : "已取消收藏") : (diaries[index][field] ? "已置顶" : "已取消置顶"));
  const activeView = document.querySelector(".view.active")?.id;
  if (activeView === "search") renderSearch();
  else if (activeView === "calendar") { renderCalendar(); if (shownDate) showDay(shownDate); }
  else renderHome();
}

function toggleCurrentFlag(field) {
  if (!currentId) {
    notify("请先保存这篇日记，再使用收藏或置顶");
    return;
  }
  const diary = diaries.find(item => item.id === currentId);
  if (!diary) return;
  diary[field] = !diary[field];
  diary.metadataUpdatedAt = new Date().toISOString();
  if (!persist()) return;
  updateFlagButtons(diary);
  notify(field === "isFavorite" ? (diary[field] ? "已收藏" : "已取消收藏") : (diary[field] ? "已置顶" : "已取消置顶"));
}

function changeMonth(step) {
  month = new Date(
    month.getFullYear(),
    month.getMonth() + step,
    1
  );

  shownDate = null;
  renderCalendar();
}

function jumpCalendar(value, date = null) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) return;
  const next = new Date();
  next.setFullYear(Number(match[1]), Number(match[2]) - 1, 1);
  month = next;
  shownDate = date;
  renderCalendar();
}

function calendarDayIcon(day, hasDiary) {
  const icons = [
    "🌸", "🎀", "✨", "🍓", "🐰", "🌈", "☁️", "🫧",
    "🌷", "🍬", "🦋", "💗", "🍀", "🧁", "🌙", "⭐",
    "🍑", "🐱", "🌼", "🍒", "🎈", "🪄", "🐣", "🌻",
    "🍡", "🪽", "🌺", "🦄", "🍭", "🎐", "💫"
  ];
  const diaryIcons = ["📖", "✍️", "💌", "📔", "📝", "🌟", "💝"];
  return hasDiary ? diaryIcons[(day - 1) % diaryIcons.length] : icons[(day - 1) % icons.length];
}

function renderCalendarSummary(year = month.getFullYear(), monthIndex = month.getMonth()) {
  const box = $("calendarSummary");
  if (!box) return;
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  const monthly = diaries.filter(diary => String(diary.date || "").slice(0, 7) === monthKey);
  const activeDays = new Set(monthly.map(diary => diary.date).filter(Boolean)).size;
  const favoriteCount = monthly.filter(diary => diary.isFavorite).length;
  const imageCount = monthly.reduce((sum, diary) => sum + (((diary.imageIds || diary.images || []).length) || 0), 0);
  box.innerHTML = monthly.length
    ? `<div class="calendar-summary-grid"><div><b>${monthly.length}</b><span>本月记录</span></div><div><b>${activeDays}</b><span>写作天数</span></div><div><b>${favoriteCount}</b><span>收藏篇数</span></div><div><b>${imageCount}</b><span>图片数量</span></div></div>`
    : '<div class="calendar-summary-empty">这个月还没有日记，日历会在你开始记录后慢慢丰富起来。</div>';
}

function renderCalendar() {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();

  $("monthTitle").textContent = `${year}年${monthIndex + 1}月`;
  $("calendarJumpMonth").value = `${String(year).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}`;

  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const totalDays = new Date(year, monthIndex + 1, 0).getDate();
  const today = localDateKey();

  const recordedDays = new Set(
    diaries.map(diary => diary.date)
  );

  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];

  let html = weekdays
    .map(day => `<div class="weekday">${day}</div>`)
    .join("");

  for (let index = 0; index < firstWeekday; index++) {
    html += `<div aria-hidden="true"></div>`;
  }

  for (let day = 1; day <= totalDays; day++) {
    const date = [
      year,
      String(monthIndex + 1).padStart(2, "0"),
      String(day).padStart(2, "0")
    ].join("-");

    const hasDiary = recordedDays.has(date);

    const classes = [
      "day",
      `cal-${(day - 1) % 12}`,
      date === today ? "today" : "",
      hasDiary ? "has" : "",
      date === shownDate ? "selected" : ""
    ].filter(Boolean).join(" ");

    html += `
      <button
        type="button"
        class="${classes}"
        data-action="show-day"
        data-date="${date}"
        aria-label="${date}${hasDiary ? "，有日记" : ""}"
      >
        <span class="day-number">${day}</span>
        ${hasDiary ? '<span class="dot"></span>' : ""}
        <span class="day-icon" aria-hidden="true">${calendarDayIcon(day, hasDiary)}</span>
      </button>
    `;
  }

  $("calendarGrid").innerHTML = html;
  renderCalendarSummary(year, monthIndex);
  renderYearTimeline(year);

  if (
    shownDate &&
    shownDate.startsWith(
      `${year}-${String(monthIndex + 1).padStart(2, "0")}`
    )
  ) {
    showDay(shownDate);
  } else {
    $("dayDiaries").innerHTML =
      `<p class="empty">点击日期查看当天的日记</p>`;
  }
}

function showDay(date) {
  shownDate = date;

  document.querySelectorAll(".day").forEach(button => {
    const dayText = String(Number(date.slice(-2)));
    button.classList.toggle(
      "selected",
      button.textContent.trim().startsWith(dayText)
    );
  });

  const list = diaries
    .filter(diary => diary.date === date)
    .sort((a, b) => {
      return String(b.confirmedAt || b.createdAt || "")
        .localeCompare(String(a.confirmedAt || a.createdAt || ""));
    });

  $("dayDiaries").innerHTML = list.length
    ? `
      <div class="hint" style="margin-bottom:10px">
        ${niceDate(date)}，共 ${list.length} 篇日记
      </div>
      ${list.map(diaryItem).join("")}
    `
    : date === localDateKey()
      ? `
        <div class="card empty">
          ${niceDate(date)}还没有日记。<br /><br />
          <button class="primary" type="button" data-action="write-for-date" data-date="${date}">
            写今天
          </button>
        </div>
      `
      : `
        <div class="card empty">
          ${niceDate(date)}还没有日记。<br /><br />
          <span class="hint">日历可查看任意日期，但只能在当天新建日记。</span>
        </div>
      `;

  renderCalendarSelectionOnly();
}

function renderCalendarSelectionOnly() {
  const buttons = $("calendarGrid").querySelectorAll(".day");

  buttons.forEach(button => {
    const dayNumber = button.querySelector(".day-number")?.textContent?.trim();
    const expectedDay = shownDate
      ? String(Number(shownDate.slice(-2)))
      : "";

    button.classList.toggle("selected", dayNumber === expectedDay);
  });
}

function writeForDate(date) {
  const today = localDateKey();
  if (date !== today) {
    notify("只能写当天的日记，其他日期仅可查看");
    return;
  }
  currentId = null;
  lastConfirmedSignature = "";

  fillEditor({
    title: "",
    content: "",
    date,
    weather: "",
    mood: getLocalProfilePreferences().commonMood || "🙂 开心",
    tags: []
  });

  $("editorHeading").textContent = "记录今天";
  $("saveState").textContent = "返回或完成都会保存";
  $("deleteBtn").classList.add("hidden");

  showView("write");
}

function syncSearchFilterButtons() {
  $("searchFilters")?.querySelectorAll("button[data-filter]").forEach(button => {
    const active = button.dataset.filter === searchFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setSearchFilter(filter = "all") {
  collectionScope = "all";
  searchFilter = ["all", "recent", "favorite", "pinned", "images"].includes(filter) ? filter : "all";
  renderSearch();
}

function updateArchiveOptions(select, values, emptyText, display = String) {
  if (!select) return;
  const stamp = JSON.stringify(values);
  if (select.dataset.values === stamp) return;
  const previous = select.value;
  select.replaceChildren(new Option(emptyText, ""), ...values.map(value => new Option(display(value), value)));
  select.value = values.includes(previous) ? previous : "";
  select.dataset.values = stamp;
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderSearch, 130);
}

function renderArchivePage(focusFirst = false, limit = window.DiarySearch.PAGE_SIZE) {
  const next = archiveRows.slice(archiveShown, archiveShown + limit);
  const resultList = $("searchList");
  const previousCount = resultList.children.length;
  resultList.insertAdjacentHTML("beforeend", next.map(item => diaryItem(item, archiveWords)).join(""));
  archiveShown += next.length;
  $("archiveMore").hidden = archiveShown >= archiveRows.length;
  $("archiveStatus").textContent = `找到 ${archiveRows.length} 篇 · 已显示 ${archiveShown} 篇`;
  if (focusFirst && next.length) resultList.children[previousCount]?.querySelector(".diary-main")?.focus();
}

function renderSearch(options = {}) {
  const initialSize = options.preserve ? Math.max(window.DiarySearch.PAGE_SIZE, archiveShown) : window.DiarySearch.PAGE_SIZE;
  clearTimeout(searchTimer);
  searchTimer = null;
  const search = window.DiarySearch;
  const values = search.optionValues(diaries);
  updateArchiveOptions($("searchMoodFilter"), values.moods, "全部心情");
  updateArchiveOptions($("searchNotebookFilter"), values.notebooks, "全部日记本");
  updateArchiveOptions($("searchMonthFilter"), values.months, "全部月份", value => `${value.replace("-", "年")}月`);
  const filters = Object.fromEntries(Object.entries(archiveFilters).map(([key,id]) => [key, $(id)?.value || ""]));
  const query = $("query")?.value || "";
  const activeCount = ["mood", "notebook", "month", "from", "to"].filter(key => Boolean(filters[key])).length;
  $("archiveFilterHint").textContent = activeCount ? `已选 ${activeCount} 项` : "";
  syncSearchFilterButtons();
  const reversedDates = filters.from && filters.to && filters.from > filters.to;
  const result = reversedDates
    ? { rows: [], words: [] }
    : search.run(diaries, { ...filters, query, filter: searchFilter, scope: collectionScope });
  archiveRows = result.rows;
  archiveWords = result.words;
  archiveShown = 0;
  $("archiveExport").hidden = !archiveRows.length;

  const summary = $("searchSummary");
  if (summary) {
    const favoriteCount = diaries.filter(diary => diary.isFavorite).length;
    const pinnedCount = diaries.filter(diary => diary.isPinned).length;
    summary.innerHTML = `<div><b>${archiveRows.length}</b><span>当前结果</span></div><div><b>${diaries.length}</b><span>总篇数</span></div><div><b>${favoriteCount}</b><span>已收藏</span></div><div><b>${pinnedCount}</b><span>已置顶</span></div>`;
  }
  $("searchList").replaceChildren();
  if (!archiveRows.length) {
    $("archiveMore").hidden = true;
    $("archiveStatus").textContent = reversedDates ? "结束日期应晚于或等于开始日期。" : "找到 0 篇";
    const message = !diaries.length ? "还没有日记可以搜索。" : "没有找到符合条件的日记。";
    $("searchList").innerHTML = `<div class="card empty archive-empty"><span>${message}</span>${
      diaries.length ? '<button data-action="reset-archive" class="ghost" type="button">重置筛选</button>' : ""
    }</div>`;
    return;
  }
  renderArchivePage(false, initialSize);
}

function clearSearch(options = {}) {
  if ($("query")) $("query").value = "";
  for (const [name, id] of Object.entries(archiveFilters)) {
    const control = $(id);
    if (control) control.value = name === "sort" ? "newest" : "";
  }
  if (!options.keepScope) {
    collectionScope = "all";
    searchFilter = "all";
  }
  if (options.render !== false) renderSearch();
  if (options.focus !== false) $("query")?.focus();
}

function exportArchiveResults() {
  if (!archiveRows.length) return;
  const matches = archiveRows.map(diaryMarkdown).join("\n\n");
  downloadBlob(new Blob(["\ufeff" + matches], { type: "text/markdown;charset=utf-8" }),
    `拾光日记-筛选结果-${localDateKey()}.md`);
  notify(`已导出 ${archiveRows.length} 篇日记的 Markdown`);
}

function applyTheme(theme) {
  if (theme === "dark") {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }

  updateThemeButton();
}

function updateThemeButton() {
  const mode = localStorage.getItem(THEME_KEY) || "system";
  const dark = document.documentElement.dataset.theme === "dark";
  if ($("themeBtn")) $("themeBtn").textContent = dark ? "切换浅色" : "切换深色";
  if ($("appearanceModeSetting")) $("appearanceModeSetting").value = ["system", "light", "dark"].includes(mode) ? mode : "system";
}

function resolveAppearanceMode(mode) {
  if (mode === "dark" || mode === "light") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

function setAppearanceMode(mode = "system") {
  const safe = ["system", "light", "dark"].includes(mode) ? mode : "system";
  localStorage.setItem(THEME_KEY, safe);
  applyTheme(resolveAppearanceMode(safe));
  updateThemeButton();
}

function toggleTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  setAppearanceMode(dark ? "light" : "dark");
}

function applyReaderTheme(theme) {
  const value = window.ShiguangThemeManager?.apply?.(theme, { persist: false }) || theme || "dusk";
  document.documentElement.dataset.readerTheme = value;
  document.documentElement.dataset.appTheme = value;
  if ($("readerThemeSetting")) $("readerThemeSetting").value = value;
  return value;
}

function setReaderTheme(theme) {
  const value = window.ShiguangThemeManager?.apply?.(theme, { persist: true }) || applyReaderTheme(theme);
  if (!window.ShiguangThemeManager) localStorage.setItem(READER_THEME_KEY, value);
  const name = window.ShiguangThemeManager?.THEMES?.[value]?.name || value;
  notify(`已应用“${name}”`);
  return value;
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataURLToBlob(value) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(value || ""));
  if (!match) return null;
  const binary = match[2] ? atob(match[3]) : decodeURIComponent(match[3]);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return new Blob([bytes], { type: match[1] || "application/octet-stream" });
}

async function exportData() {
  if (!diaries.length && !trash.length) {
    notify("目前还没有内容可以备份");
    return;
  }
  if (!window.BackupService) {
    notify("备份组件未加载，请重新打开应用");
    return;
  }
  try {
    notify("正在整理ZIP完整备份…");
    const blob = await BackupService.createPackage({
      diaries,
      trash,
      settings: collectLocalSettings(),
      getAsset
    });
    downloadBlob(blob, `拾光日记备份-${localDateKey()}.zip`);
    localStorage.setItem("shiguang-last-backup-v1", new Date().toISOString());
    notify("ZIP完整备份已导出");
  } catch (error) {
    console.error("导出备份失败：", error);
    await AppDialog.alert(`备份生成失败：${error.message || error}`, "导出失败");
  }
}

function mergeImportedDiaries(current, imported, mode) {
  if (mode === "overwrite") return imported;
  const currentMap = new Map(current.map(item => [item.id, item]));
  if (mode === "missing") {
    imported.forEach(item => { if (!currentMap.has(item.id)) currentMap.set(item.id, item); });
    return [...currentMap.values()];
  }
  imported.forEach(item => {
    const existing = currentMap.get(item.id);
    if (!existing) {
      currentMap.set(item.id, item);
      return;
    }
    const importedTime = new Date(item.updatedAt || item.confirmedAt || 0).getTime();
    const currentTime = new Date(existing.updatedAt || existing.confirmedAt || 0).getTime();
    if (importedTime >= currentTime) currentMap.set(item.id, item);
  });
  return [...currentMap.values()];
}

async function importData(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  let diariesSaved = false;

  try {
    if (!window.BackupService) throw new Error("备份组件未加载");
    const packageData = await BackupService.readPackage(file);
    const normalized = (packageData.diaries || [])
      .filter(item => item && typeof item === "object")
      .map(normalizeDiary);
    const importedTrash = (packageData.trash || [])
      .filter(item => item && typeof item === "object")
      .map(normalizeDiary);
    const versionCount = normalized.reduce((sum, item) => sum + (item.versions?.length || 0), 0);
    const imageCount = packageData.imageBlobs?.size || 0;

    const mode = await AppDialog.choice(
      `备份包含 ${normalized.length} 篇日记、${versionCount} 个历史版本、${imageCount} 张图片。\n导入前会自动建立安全快照。`,
      [
        { label: "合并并保留较新版本", value: "merge", primary: true },
        { label: "仅补充缺失内容", value: "missing" },
        ...(packageData.single ? [] : [
          { label: "覆盖当前日记", value: "overwrite", className: "danger dialog-danger" }
        ])
      ],
      { title: "导入拾光日记备份" }
    );
    if (!mode) return;

    const previousDiaries = diaries;
    const nextDiaries = mergeImportedDiaries(diaries, normalized, mode);
    const currentTrashMap = new Map(trash.map(item => [item.id, item]));
    importedTrash.forEach(item => { if (!currentTrashMap.has(item.id)) currentTrashMap.set(item.id, item); });
    const nextTrash = mode === "overwrite" ? importedTrash : [...currentTrashMap.values()];
    const imageEntries = [];
    for (const [id, value] of packageData.imageBlobs || []) {
      const blob = typeof value === "string" ? dataURLToBlob(value) : value;
      if (!(blob instanceof Blob)) throw new Error("备份中的图片无法读取");
      imageEntries.push([id, blob]);
    }
    localStorage.setItem(RECOVERY_KEY, JSON.stringify(previousDiaries));
    if (imageEntries.length) await putAssets(imageEntries);

    const ignoredLegacySettings = new Set([
      "shiguang-app-lock-v1",
      "shiguang-gesture-lock-v1",
      "shiguang-gesture-lock-v1-length",
      "shiguang-biometric-id-v1",
      "shiguang-auto-lock-v1",
      "shiguang-deepseek-direct-config-v1",
      "shiguang-deepseek-direct-session-v1"
    ]);
    Object.entries(packageData.settings || {}).forEach(([key, value]) => {
      if (ignoredLegacySettings.has(key)) return;
      if (!((key.startsWith("diary_") || key.startsWith("shiguang-")) && typeof value === "string")) return;
      if (/shiguang-pet-ai-config-v\d+/.test(key)) {
        const safe = safeParse(value, {});
        if (safe && typeof safe === "object") { delete safe.apiKey; delete safe.accessKey; delete safe.authorization; }
        localStorage.setItem(key, JSON.stringify(safe || {}));
        return;
      }
      localStorage.setItem(key, value);
    });

    diaries = nextDiaries;
    if (!persist()) {
      diaries = previousDiaries;
      throw new Error("日记写入失败");
    }
    diariesSaved = true;
    trash = nextTrash;
    persistTrash();
    if (!packageData.single) localStorage.removeItem(DRAFT);
    renderHome();
    renderCalendar();
    renderSearch();
    await window.ShiguangBackgroundManager?.applyAll?.();
    window.ProfileCenter?.refresh?.();
    notify(`导入成功：当前共有 ${diaries.length} 篇日记`);
  } catch (error) {
    console.error("导入失败：", error);
    const detail = diariesSaved ? "日记已写入，请检查回收站及设置。" : "日记列表未更新。";
    await AppDialog.alert(`导入未完成：${error.message || "文件格式不正确"}\n${detail}`, "导入未完成");
  } finally {
    event.target.value = "";
  }
}

async function clearAll() {
  if (!diaries.length && !localStorage.getItem(DRAFT)) {
    notify("本机目前没有日记数据");
    return;
  }
  const firstConfirm = await AppDialog.confirm(
    "确定清空本机所有日记、回收站和未完成草稿吗？此操作无法撤销。",
    { title: "清空本机数据", confirmText: "继续", danger: true }
  );
  if (!firstConfirm) return;
  const secondConfirm = await AppDialog.confirm(
    "请再次确认：所有日记都会被永久删除。建议先导出ZIP备份。",
    { title: "最后确认", confirmText: "永久清空", danger: true }
  );
  if (!secondConfirm) return;

  localStorage.setItem(RECOVERY_KEY, JSON.stringify(diaries));
  const diaryAssetIds = [...new Set([...diaries, ...trash].flatMap(item => item.images || []))];
  diaries = [];
  currentId = null;
  shownDate = null;
  trash = [];
  localStorage.setItem(KEY, "[]");
  localStorage.removeItem(DRAFT);
  localStorage.setItem(TRASH_KEY, "[]");
  window.StorageManager?.writeDiaries([]);
  window.StorageManager?.writeTrash([]);
  for (const assetId of diaryAssetIds) await deleteAsset(assetId).catch(() => {});

  fillEditor({
    title: "",
    content: "",
    date: localDateKey(),
    weather: "",
    mood: "🙂 开心",
    tags: []
  });
  renderHome();
  renderCalendar();
  renderSearch();
  renderTrash();
  notify("本机日记数据已清空；最近一次安全快照仍可恢复");
}

/* ===== 高级版：本地资产、锁、回收站、导出与固定角落伙伴 ===== */

function openAssetDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ASSET_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function putAssets(entries) {
  const db = await openAssetDB();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("assets", "readwrite");
      const store = transaction.objectStore("assets");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error("图片写入已中止"));
      try {
        for (const [key, value] of entries) store.put(value, key);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

async function putAsset(key, value) {
  await putAssets([[key, value]]);
  return key;
}

async function getAsset(key) {
  const db = await openAssetDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("assets", "readonly");
    const request = transaction.objectStore("assets").get(key);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function deleteAsset(key) {
  const db = await openAssetDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("assets", "readwrite");
    transaction.objectStore("assets").delete(key);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

async function clearAssetDB() {
  const db = await openAssetDB();
  return new Promise(resolve => {
    const transaction = db.transaction("assets", "readwrite");
    transaction.objectStore("assets").clear();
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); resolve(); };
  });
}

function applyEditorFormat() {
  const content = $("content");
  if (!content) return;
  const size = Math.max(14, Math.min(40, Number($("fontSize")?.value || 20)));
  const spacing = Math.max(0, Math.min(8, Number($("letterSpacing")?.value || 1)));
  const lineHeight = Math.max(1.2, Math.min(3, Number($("lineHeight")?.value || 1.9)));
  const color = $("textColor")?.value || "#4f4245";
  const weight = Math.max(400, Math.min(700, Number($("fontWeight")?.value || 400)));
  const align = ["left", "center", "right"].includes($("textAlign")?.value) ? $("textAlign").value : "left";
  content.style.fontFamily = `"${activeEditorFont}",${window.DiaryFontManager?.safeFallback || "system-ui,sans-serif"}`;
  content.style.fontSize = `${size}px`;
  content.style.letterSpacing = `${spacing}px`;
  content.style.lineHeight = String(lineHeight);
  content.style.color = color;
  content.style.fontWeight = String(weight);
  content.style.textAlign = align;
  localStorage.setItem("diary_font_size", String(size));
  localStorage.setItem("diary_letter_spacing", String(spacing));
  localStorage.setItem("diary_line_height", String(lineHeight));
  localStorage.setItem("diary_text_color", color);
  localStorage.setItem("diary_font_weight", String(weight));
  localStorage.setItem("diary_text_align", align);
  const selected = diaryFonts.find(font => font.family === activeEditorFont);
  if ($("fontFamily")) $("fontFamily").textContent = selected ? selected.name : "选择字体";
}

function resetEditorFormat() {
  activeEditorFont = window.DiaryFontManager?.getRole("body") || "LXGW WenKai";
  if ($("fontSize")) $("fontSize").value = 20;
  if ($("letterSpacing")) $("letterSpacing").value = 1;
  if ($("lineHeight")) $("lineHeight").value = 1.9;
  if ($("textColor")) $("textColor").value = "#4f4245";
  if ($("fontWeight")) $("fontWeight").value = "400";
  if ($("textAlign")) $("textAlign").value = "left";
  applyEditorFormat();
  autosave();
  notify("已恢复默认排版");
}


function captureEditorSelection() {
  const selection = window.getSelection();
  const content = $("content");
  if (!selection?.rangeCount || !content) return;
  const range = selection.getRangeAt(0);
  if (content.contains(range.commonAncestorContainer)) savedEditorRange = range.cloneRange();
}

function restoreEditorSelection() {
  if (!savedEditorRange) return false;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(savedEditorRange);
  return true;
}

function renderFontGrid() {
  const grid = $("fontGrid");
  if (!grid) return;
  grid.innerHTML = "";
  const query = $("fontSearch")?.value || "";
  const fonts = window.DiaryFontManager?.search(query, favoriteFontsOnly) || diaryFonts;
  fonts.forEach(font => {
    const wrap = document.createElement("div");
    wrap.className = "font-option-wrap";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "font-option";
    button.innerHTML = `<b>${esc(font.name)} · ${esc(font.note)}</b><span>拾起今天的光，写下真实心情</span><small>离线字体 · ${esc(font.license || "开放许可")}</small>`;
    window.DiaryFontManager?.observePreview(button.querySelector("span"), font.family);
    button.addEventListener("pointerdown", event => event.preventDefault());
    button.addEventListener("click", () => applySelectedFont(font.family, font.name));
    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.className = "font-favorite";
    favorite.textContent = window.DiaryFontManager?.isFavorite(font.family) ? "★" : "☆";
    favorite.setAttribute("aria-label", `收藏${font.name}`);
    favorite.addEventListener("click", event => {
      event.stopPropagation();
      window.DiaryFontManager?.toggleFavorite(font.family);
      renderFontGrid();
    });
    wrap.append(button, favorite);
    grid.appendChild(wrap);
  });
  if (!fonts.length) grid.innerHTML = '<div class="hint">没有找到符合条件的字体</div>';
  renderRecentFonts();
}

function renderRecentFonts() {
  const host = $("recentFonts");
  if (!host) return;
  const recent = window.DiaryFontManager?.getRecent() || [];
  host.innerHTML = recent.length
    ? `<span>最近使用：</span>${recent.map(font => `<button type="button" data-recent-font="${esc(font.family)}">${esc(font.name)}</button>`).join("")}`
    : '<span>最近使用：暂无</span>';
  host.querySelectorAll("[data-recent-font]").forEach(button => {
    button.addEventListener("click", () => {
      const font = diaryFonts.find(item => item.family === button.dataset.recentFont);
      if (font) applySelectedFont(font.family, font.name);
    });
  });
}

function toggleFavoriteFontFilter() {
  favoriteFontsOnly = !favoriteFontsOnly;
  if ($("favoriteFontFilter")) $("favoriteFontFilter").textContent = favoriteFontsOnly ? "★ 显示全部" : "☆ 只看收藏";
  renderFontGrid();
}

function toggleFontPanel(force) {
  const panel = $("fontPanel");
  if (!panel) return;
  if (force !== false) captureEditorSelection();
  const shouldShow = typeof force === "boolean" ? force : !panel.classList.contains("show");
  panel.classList.toggle("show", shouldShow);
  if (!shouldShow && $("write")?.classList.contains("active")) {
    window.setTimeout(() => $("content")?.focus(), 30);
  }
}

async function applySelectedFont(family, displayName) {
  const content = $("content");
  if (!content) return;
  await window.DiaryFontManager?.ensure(family);
  content.focus();
  restoreEditorSelection();
  const selection = window.getSelection();
  const hasSelection = Boolean(selection?.rangeCount && !selection.getRangeAt(0).collapsed);
  if (hasSelection) {
    styleEditorSelection({ fontFamily: `"${family}",${window.DiaryFontManager?.safeFallback || "system-ui,sans-serif"}` });
  }
  activeEditorFont = family;
  applyEditorFormat();
  window.DiaryFontManager?.remember(family);
  captureEditorSelection();
  autosave();
  renderRecentFonts();
  toggleFontPanel(false);
  notify(`整篇正文已切换为“${displayName}”`);
}

function optimizeImage(file, filterMode = "none") {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const source = URL.createObjectURL(file);
    image.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      context.filter = filterMode === "warm"
        ? "saturate(1.12) sepia(.12) brightness(1.04)"
        : filterMode === "mono"
          ? "grayscale(1) contrast(1.05)"
          : "none";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(source);
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("图片处理失败")), "image/jpeg", .88);
    };
    image.onerror = () => { URL.revokeObjectURL(source); reject(new Error("无法读取图片")); };
    image.src = source;
  });
}

async function handleEditorImages(event) {
  const files = [...(event.target.files || [])].filter(file => file.type.startsWith("image/"));
  if (!files.length) return;
  const filterMode = ["none", "warm", "mono"].includes($("imageFilterMode")?.value) ? $("imageFilterMode").value : "none";
  try {
    $("content")?.focus();
    restoreEditorSelection();
    for (const file of files.slice(0, 12)) {
      const blob = await optimizeImage(file, filterMode);
      const id = `diary-image-${makeId()}`;
      await putAsset(id, blob);
      editorImageIds.push(id);
      const figure = appendInlineImagePlaceholder(id, savedEditorRange?.cloneRange());
      const image = figure?.querySelector("img[data-asset-id]");
      if (image) {
        const url = URL.createObjectURL(blob);
        editorImageUrls.push(url);
        image.src = url;
      }
    }
    editorImageIds = collectInlineImageIds($("content"));
    markStarted();
    autosave();
    notify(`已在光标位置插入 ${Math.min(files.length, 12)} 张图片`);
  } catch (error) {
    console.error(error);
    notify("图片处理失败，请换一张图片重试");
  } finally {
    event.target.value = "";
  }
}

async function renderEditorImages() {
  await hydrateEditorInlineImages();
}

async function removeEditorImage(id) {
  await removeInlineImage(id);
}


function persistTrash() {
  localStorage.setItem(TRASH_KEY, JSON.stringify(trash));
  window.StorageManager?.writeTrash(trash);
  renderTrash();
}

function purgeExpiredTrash(showMessage = false) {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const before = trash.length;
  trash = trash.filter(item => new Date(item.deletedAt || 0).getTime() >= cutoff);
  persistTrash();
  if (showMessage) notify(before === trash.length ? "没有过期项目" : `已清理 ${before - trash.length} 篇过期日记`);
}

function renderTrash() {
  const container = $("trashList");
  if (!container) return;
  if (!trash.length) {
    container.innerHTML = '<div class="hint">回收站为空</div>';
    return;
  }
  container.innerHTML = trash
    .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
    .map(item => {
      const left = Math.max(0, 7 - Math.floor((Date.now() - new Date(item.deletedAt).getTime()) / 86400000));
      return `<div class="trash-item"><div><b>${esc(diaryDisplayTitle(item))}</b><div class="hint">剩余约 ${left} 天</div></div><div class="setting-actions"><button class="ghost" type="button" data-action="restore-trash" data-id="${esc(item.id)}">恢复</button><button class="danger" type="button" data-action="delete-trash" data-id="${esc(item.id)}">彻底删除</button></div></div>`;
    }).join("");
}

function restoreTrash(id) {
  const index = trash.findIndex(item => item.id === id);
  if (index < 0) return;
  const restored = normalizeDiary(trash[index]);
  delete restored.deletedAt;
  diaries.push(restored);
  trash.splice(index, 1);
  persist();
  persistTrash();
  renderHome();
  notify("日记已恢复");
}

async function deleteTrashForever(id) {
  const item = trash.find(entry => entry.id === id);
  if (!item || !await AppDialog.confirm(`彻底删除《${diaryDialogName(item)}》吗？此操作无法恢复。`, { title: "彻底删除", confirmText: "永久删除", danger: true })) return;
  for (const imageId of item.images || []) await deleteAsset(imageId).catch(() => {});
  trash = trash.filter(entry => entry.id !== id);
  persistTrash();
  notify("已彻底删除");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function exportTXT() {
  if (!diaries.length) return notify("目前还没有日记可以导出");
  const text = [...diaries]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(diary => [
      `《${diaryDisplayTitle(diary)}》`,
      `${niceDate(diary.date)}  ${diary.mood || ""}  ${diary.weather || ""}  ${diary.location || ""}`,
      `日记本：${diary.notebook || "生活日记"}  标签：${(diary.tags || []).join("、") || "无"}`,
      "",
      diary.content || "",
      "",
      `首次完成：${formatDateTime(diary.confirmedAt || diary.createdAt)}`,
      "\n" + "═".repeat(32) + "\n"
    ].join("\n")).join("\n");
  downloadBlob(new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }), `拾光日记-${localDateKey()}.txt`);
  notify("TXT 已导出");
}

function diaryMarkdown(diary) {
  const tags = (diary.tags || []).map(tag => `#${tag}`).join(" ");
  return [
    `# ${diaryDisplayTitle(diary)}`,
    "",
    `- 日期：${diary.date || ""}`,
    `- 心情：${diary.mood || "未记录"}`,
    `- 天气：${diary.weather || "未记录"}`,
    `- 日记本：${diary.notebook || "生活日记"}`,
    `- 地点：${diary.location || "未记录"}`,
    `- 标签：${tags || "无"}`,
    "",
    String(diary.content || ""),
    "",
    `> 首次完成：${formatDateTime(diary.confirmedAt || diary.createdAt)}`,
    diary.updatedAt && diary.updatedAt !== (diary.confirmedAt || diary.createdAt) ? `> 最近修改：${formatDateTime(diary.updatedAt)}` : "",
    "",
    "---",
    ""
  ].filter(line => line !== "").join("\n");
}

function exportMarkdown() {
  if (!diaries.length) return notify("目前还没有日记可以导出");
  const content = [...diaries]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(diaryMarkdown)
    .join("\n\n");
  downloadBlob(new Blob(["\ufeff" + content], { type: "text/markdown;charset=utf-8" }), `拾光日记-${localDateKey()}.md`);
  localStorage.setItem("shiguang-last-backup-v1", new Date().toISOString());
  notify("Markdown 已导出");
}

function exportJSON() {
  if (!diaries.length && !trash.length) return notify("目前还没有内容可以导出");
  const payload = {
    format: "shiguang-diary-json-v1",
    exportedAt: new Date().toISOString(),
    diaries,
    trash,
    profile: safeParse(localStorage.getItem("shiguang-profile-v1"), {}),
    petChatSettings: safeParse(localStorage.getItem("shiguang-pet-chat-settings-v1"), {}),
    settings: collectLocalSettings()
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }), `拾光日记-${localDateKey()}.json`);
  localStorage.setItem("shiguang-last-backup-v1", new Date().toISOString());
  notify("JSON 已导出");
}

async function exportCurrentDiary() {
  const id = readerDiaryId || currentId;
  const diary = diaries.find(item => item.id === id);
  if (!diary) return notify("请先打开一篇日记");
  const format = await AppDialog.choice("选择单篇日记导出格式。导出不会修改原文。", [
    { label: "Markdown", value: "md", primary: true },
    { label: "TXT", value: "txt" },
    { label: "JSON", value: "json" }
  ], { title: "导出本篇日记" });
  if (!format) return;
  const safeName = diaryDisplayTitle(diary).replace(/[\\/:*?"<>|]/g, "_").slice(0, 48) || diary.date || "日记";
  if (format === "md") {
    downloadBlob(new Blob(["\ufeff" + diaryMarkdown(diary)], { type: "text/markdown;charset=utf-8" }), `${safeName}.md`);
  } else if (format === "json") {
    try {
      const images = await Promise.all(BackupService.diaryImageIds([diary]).map(async id => {
        const blob = await getAsset(id);
        return blob ? [id, await blobToDataURL(blob)] : null;
      }));
      const assets = Object.fromEntries(images.filter(Boolean));
      const data = { format: "shiguang-single-diary-v1", exportedAt: new Date().toISOString(), diary, assets };
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }), `${safeName}.json`);
    } catch (error) {
      await AppDialog.alert(`单篇日记导出失败：${error.message || error}`, "导出失败");
      return;
    }
  } else {
    const text = [`《${diaryDisplayTitle(diary)}》`, niceDate(diary.date), diary.mood || "", diary.weather || "", "", diary.content || ""].join("\n");
    downloadBlob(new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }), `${safeName}.txt`);
  }
  notify("单篇日记已导出");
}

function exportPDF() {
  if (!diaries.length) return notify("目前还没有日记可以导出");
  const printWindow = window.open("", "_blank");
  if (!printWindow) return notify("请允许弹窗后再导出 PDF");
  const fontLinks = [...document.querySelectorAll('link[rel="stylesheet"][href*="assets/fonts/"]')]
    .map(link => `<link rel="stylesheet" href="${new URL(link.getAttribute("href"), location.href).href}">`)
    .join("");
  const articles = [...diaries]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(diary => {
      const body = diary.contentHtml
        ? sanitizeEditorHTML(diary.contentHtml)
        : esc(diary.content || "").replace(/\n/g, "<br>");
      const family = diary.format?.family || "Noto Serif SC";
      return `<article style="font-family:'${esc(family)}','Noto Serif SC',serif">
        <h2>${esc(diaryDisplayTitle(diary))}</h2>
        <small>${esc(niceDate(diary.date))} · ${esc(diary.mood)} · ${esc(diary.weather || "未记录天气")}</small>
        <div class="diary-body">${body}</div>
      </article>`;
    }).join("");
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>拾光日记</title>${fontLinks}<style>body{font-family:'Noto Serif SC',serif;max-width:760px;margin:auto;padding:30px;color:#332b30}article{page-break-after:always;padding:20px 0}h2{color:#8a516d}.diary-body{line-height:1.9;white-space:normal;margin-top:18px}.diary-body div,.diary-body p{margin:.5em 0}small{color:#777}</style></head><body><h1>拾光日记</h1>${articles}<script>onload=()=>document.fonts.ready.then(()=>setTimeout(()=>print(),250))<\/script></body></html>`);
  printWindow.document.close();
  notify("已打开打印窗口，可选择“保存为 PDF”");
}

function renderYearTimeline(year = month.getFullYear()) {
  const container = $("yearTimeline");
  if (!container) return;
  $("timelineTitle").textContent = `${year} 年度时光轴`;
  const rows = [];
  for (let value = 0; value < 12; value++) {
    const key = `${year}-${String(value + 1).padStart(2, "0")}`;
    const list = diaries.filter(item => String(item.date || "").startsWith(key));
    if (!list.length) continue;
    const moodCounts = {};
    list.forEach(item => { moodCounts[item.mood] = (moodCounts[item.mood] || 0) + 1; });
    const mood = Object.entries(moodCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "未记录";
    rows.push(`<div class="timeline-month"><span><b>${value + 1} 月</b><br><small>${esc(mood)}</small></span><span>${list.length} 篇 · ${list.reduce((sum, item) => sum + String(item.content || "").replace(/\s/g, "").length, 0)} 字</span></div>`);
  }
  container.innerHTML = rows.length ? rows.join("") : '<div class="hint">这一年还没有日记记录</div>';
}

function exportYearReview() {
  const year = month.getFullYear();
  const selected = diaries.filter(item => String(item.date || "").startsWith(String(year)));
  if (!selected.length) return notify("这一年还没有日记");
  const text = selected.map(item => `${item.date}｜${diaryDisplayTitle(item)}｜${item.mood || ""}\n${item.content || ""}`).join("\n\n");
  downloadBlob(new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }), `拾光日记-${year}年度回顾.txt`);
}

function renderFontRoleSettings() {
  const roles = {
    titleFontSetting: "title",
    bodyFontSetting: "body",
    uiFontSetting: "ui"
  };
  Object.entries(roles).forEach(([id, role]) => {
    const select = $(id);
    if (!select) return;
    select.innerHTML = diaryFonts
      .map(font => `<option value="${esc(font.family)}">${esc(font.name)} · ${esc(font.note)}</option>`)
      .join("");
    select.value = window.DiaryFontManager?.getRole(role) || "";
  });
}

async function setFontRole(role, family) {
  const font = diaryFonts.find(item => item.family === family);
  const changed = await window.DiaryFontManager?.setRole(role, family);
  if (!changed) {
    renderFontRoleSettings();
    notify("字体加载失败，已保留原来的安全字体");
    return;
  }
  if (role === "body" && !currentId) {
    activeEditorFont = family;
    applyEditorFormat();
  }
  renderFontRoleSettings();
  renderRecentFonts();
  notify(`${font?.name || "字体"}已立即应用`);
}

function resetGlobalFonts() {
  window.DiaryFontManager?.reset();
  activeEditorFont = window.DiaryFontManager?.getRole("body") || "LXGW WenKai";
  renderFontRoleSettings();
  applyEditorFormat();
  notify("已恢复各区域默认字体");
}

async function importCustomAvatar(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const blob = await optimizeImage(file, "none");
    await putAsset("custom-avatar", blob);
    await applyCustomAvatar();
    notify("自定义头像已保存");
  } catch (error) {
    notify("头像导入失败");
  } finally {
    event.target.value = "";
  }
}

async function applyCustomAvatar() {
  const blob = await getAsset("custom-avatar").catch(() => null);
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  document.querySelectorAll(".brand img, #lockAvatar").forEach(image => { image.src = url; });
}

async function importProfileAvatar(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const blob = await optimizeImage(file, "none");
    await putAsset("profile-avatar", blob);
    await applyProfileAvatar();
    notify("个人头像已更新");
  } catch (error) {
    console.error("profile avatar import failed", error);
    notify("个人头像设置失败");
  } finally {
    event.target.value = "";
  }
}

async function applyProfileAvatar() {
  const button = $("profileAvatarBtn");
  const image = $("profileAvatarImage");
  const placeholder = $("profileAvatarPlaceholder");
  if (!button || !image || !placeholder) return;
  const blob = await getAsset("profile-avatar").catch(() => null);
  if (profileAvatarObjectUrl) {
    URL.revokeObjectURL(profileAvatarObjectUrl);
    profileAvatarObjectUrl = "";
  }
  if (!blob) {
    image.hidden = true;
    image.removeAttribute("src");
    placeholder.hidden = false;
    button.classList.remove("has-avatar");
    window.dispatchEvent(new CustomEvent("shiguang:profile-avatar-updated", { detail: { hasAvatar: false } }));
    return;
  }
  profileAvatarObjectUrl = URL.createObjectURL(blob);
  image.src = profileAvatarObjectUrl;
  image.hidden = false;
  placeholder.hidden = true;
  button.classList.add("has-avatar");
  window.dispatchEvent(new CustomEvent("shiguang:profile-avatar-updated", { detail: { hasAvatar: true } }));
}

function openUtilityModal(title, html) {
  const modal = $("utilityModal");
  if (!modal) return;
  $("utilityModalTitle").textContent = title;
  $("utilityModalContent").innerHTML = html;
  modal.classList.add("show");
}

function closeUtilityModal() {
  $("utilityModal")?.classList.remove("show");
}

async function showStorageDiagnostics() {
  const storageState = await window.StorageManager?.diagnostics?.() || { indexedDBPrimary: false, updatedAt: null };
  const diaryBytes = new Blob([localStorage.getItem(KEY) || "[]"]).size;
  const draftBytes = new Blob([localStorage.getItem(DRAFT) || ""]).size;
  const versions = diaries.reduce((sum, diary) => sum + (diary.versions?.length || 0), 0);
  const images = diaries.reduce((sum, diary) => sum + (diary.images?.length || 0), 0);
  let quotaText = "当前环境未提供总空间信息";
  if (navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      const mb = value => (Number(value || 0) / 1024 / 1024).toFixed(1);
      quotaText = `浏览器已使用约 ${mb(estimate.usage)} MB / 可用配额约 ${mb(estimate.quota)} MB`;
    } catch (_) {}
  }
  openUtilityModal("数据与运行检查", `
    <div class="diagnostic-grid">
      <div><b>${diaries.length}</b><span>篇日记</span></div>
      <div><b>${images}</b><span>张本地图片</span></div>
      <div><b>${versions}</b><span>个历史版本</span></div>
      <div><b>${(diaryBytes/1024).toFixed(1)} KB</b><span>日记索引大小</span></div>
    </div>
    <p>${esc(quotaText)}</p>
    <p>草稿占用：${(draftBytes/1024).toFixed(1)} KB；最近一次安全快照：${localStorage.getItem(RECOVERY_KEY) ? "可恢复" : "暂无"}。</p>
    <p>主数据状态：${storageState.indexedDBPrimary ? "本机存储与 IndexedDB 副本已启用" : "正在使用本机兼容存储"}${storageState.updatedAt ? ` · 最近同步 ${esc(formatDateTime(storageState.updatedAt))}` : ""}。</p>
    <p class="hint">旧键名继续保留用于兼容；正文、历史版本与回收站会同步到 IndexedDB，图片继续保存在本地资源库。保存前会保留安全快照。</p>`);
}

async function restoreRecoverySnapshot() {
  const raw = localStorage.getItem(RECOVERY_KEY);
  if (!raw) return notify("暂无可恢复的安全快照");
  const recovered = safeParse(raw, null);
  if (!Array.isArray(recovered)) return notify("安全快照已损坏，无法恢复");
  if (!await AppDialog.confirm(`将恢复 ${recovered.length} 篇日记的上一次快照。当前内容会先成为新的安全快照。`, { title: "恢复安全快照", confirmText: "恢复", danger: true })) return;
  const current = localStorage.getItem(KEY) || "[]";
  localStorage.setItem(RECOVERY_KEY, current);
  diaries = recovered.map(normalizeDiary);
  persist();
  renderHome(); renderCalendar(); renderSearch();
  notify("已恢复上一次安全快照");
}

let petPreviewTimer = 0;
function previewPetActions() {
  const actions = [
    ["idle", "安静陪伴"], ["wave", "挥手问候"],
    ["happy", "开心庆祝"], ["encourage", "温柔鼓励"]
  ];
  let index = 0;
  clearTimeout(petPreviewTimer);
  window.PetManager?.show(true);
  const run = () => {
    if (index >= actions.length) {
      window.PetManager?.playAction("idle", { silent: true });
      return notify("桌宠动作预览完成");
    }
    const [action, label] = actions[index++];
    window.PetManager?.playAction(action, { text: label, duration: 1650 });
    petPreviewTimer = setTimeout(run, 1750);
  };
  run();
}

async function customizeNotebookCover() {
  const values = await AppDialog.form("自定义日记本封面", [
    { name: "notebook", label: "日记本名称", value: "生活日记", maxLength: 30, required: true },
    { name: "icon", label: "封面图标", value: "🌷", maxLength: 4, required: true },
    { name: "colorA", label: "起始颜色", type: "color", value: "#f39aba" },
    { name: "colorB", label: "结束颜色", type: "color", value: "#98c9b5" }
  ]);
  if (!values) return;
  const covers = safeParse(localStorage.getItem(NOTEBOOK_COVER_KEY), {});
  covers[values.notebook] = { icon: values.icon || "🌷", colorA: values.colorA, colorB: values.colorB };
  localStorage.setItem(NOTEBOOK_COVER_KEY, JSON.stringify(covers));
  renderHome();
  notify("日记本封面已保存");
}

window.putAsset = putAsset;
window.getAsset = getAsset;
window.deleteAsset = deleteAsset;

window.DiaryAppBridge = Object.freeze({
  getDiaries() {
    return diaries.map(item => ({ ...item, tags: [...(item.tags || [])], versions: [...(item.versions || [])] }));
  },
  getTrash() {
    return trash.map(item => ({ ...item }));
  },
  getDraft() {
    return safeParse(localStorage.getItem(DRAFT), null);
  },
  getCurrentView() {
    return document.querySelector(".view.active")?.id || "home";
  },
  getCurrentDiary() {
    const id = readerDiaryId || currentId;
    const diary = diaries.find(item => item.id === id);
    return diary ? { ...diary, tags: [...(diary.tags || [])], versions: [...(diary.versions || [])] } : null;
  },
  getEditorSnapshot() {
    captureEditorSelection();
    return {
      id: currentId || "",
      title: $("title")?.value || "",
      content: getContentText(),
      contentHtml: getContentHTML(),
      selectedText: savedEditorRange ? String(savedEditorRange.toString() || "") : "",
      date: $("date")?.value || localDateKey(),
      weather: $("weather")?.value || "",
      mood: chosenMood || "",
      tags: String($("tags")?.value || "").split(/[,，]/).map(item => item.trim()).filter(Boolean),
      location: $("location")?.value || "",
      notebook: $("notebook")?.value || "生活日记"
    };
  },
  applyWritingAssistantResult(text, operation = "append") {
    const clean = String(text || "").trim();
    if (!$("write")?.classList.contains("active")) return false;
    /* 标题、标签与整篇替换允许空文本，用于撤销到原本为空的状态。 */
    if (operation === "title") {
      $("title").value = clean.replace(/^#+\s*/, "").split(/\r?\n/)[0].replace(/^['“”"]|['“”"]$/g, "").slice(0, 80);
      syncFocusTitle(); markStarted(); autosave(); return true;
    }
    if (operation === "tags") {
      const tags = clean.replace(/#/g, "").split(/[,，、\n]/).map(item => item.trim()).filter(Boolean).slice(0, 12);
      $("tags").value = tags.join(", "); markStarted(); autosave(); return true;
    }
    if (operation === "replace-body") {
      setContentText(clean); markStarted(); updateWordCount(); autosave(); $("content")?.focus(); return true;
    }
    if (!clean) return false;
    if (operation === "replace-selection" && savedEditorRange && $("content")?.contains(savedEditorRange.commonAncestorContainer)) {
      restoreEditorSelection();
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : savedEditorRange;
      range.deleteContents();
      const node = document.createTextNode(clean);
      range.insertNode(node);
      range.setStartAfter(node); range.collapse(true);
      selection?.removeAllRanges(); selection?.addRange(range);
      savedEditorRange = range.cloneRange();
      markStarted(); updateWordCount(); autosave(); return true;
    }
    return insertTextAtEditorSelection(`\n${clean}\n`) && (markStarted(), updateWordCount(), autosave(), true);
  },
  captureEditorSelection,
  getStreak,
  openDiary(id) { return openDiaryViewer(id); },
  openCollection(scope = "all") { return openDiaryCollection(scope); },
  showView(id) { return showView(id); },
  renderAll() { renderHome(); renderCalendar(); renderSearch(); renderTrash(); },
  async addTextToCurrentDiary(text, position = "cursor") {
    const clean = String(text || "").trim();
    if (!clean) return false;
    const append = () => {
      const area = $("content");
      if (!area) return false;
      if (["start", "end"].includes(position)) {
        area.focus();
        const range = document.createRange();
        range.selectNodeContents(area);
        range.collapse(position === "start");
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        savedEditorRange = range.cloneRange();
      }
      insertTextAtEditorSelection(`${position === "start" ? "" : "\n"}${clean}\n`);
      markStarted();
      autosave();
      notify("已插入桌宠生成内容，请由你确认后保存");
      return true;
    };
    if ($("write")?.classList.contains("active")) return append();
    if ($("reader")?.classList.contains("active") && readerDiaryId) {
      editViewedDiary();
      window.setTimeout(append, 300);
      return true;
    }
    return false;
  },
  getFontOptions() {
    return diaryFonts.map(font => ({ family: font.family, name: font.name }));
  },
  async setDefaultBodyFont(family) {
    return setFontRole("body", family);
  },
  setReaderTheme(theme) { return window.setReaderTheme(theme); },
  applyTheme(theme) {
    return window.setAppearanceMode(theme);
  },
  notify(message) { notify(message); }
});

async function init() {
  /* WebCat-18 继续移除密码与锁屏流程；只清理旧配置，不触碰任何日记或图片数据。 */
  ["shiguang-app-lock-v1", "shiguang-gesture-lock-v1", "shiguang-gesture-lock-v1-length", "shiguang-biometric-id-v1", "shiguang-auto-lock-v1"].forEach(key => {
    try { localStorage.removeItem(key); } catch (error) { console.warn("清理旧锁定配置失败：", error); }
  });
  const saved = window.StorageManager
    ? await window.StorageManager.readDiaries()
    : safeParse(localStorage.getItem(KEY), []);

  diaries = Array.isArray(saved)
    ? saved.filter(item => item && typeof item === "object").map(normalizeDiary)
    : [];

  await migrateLegacyDiaryImages();
  persist();
  const legacyTrash = safeParse(localStorage.getItem(TRASH_KEY), []);
  trash = window.StorageManager
    ? await window.StorageManager.readTrash(Array.isArray(legacyTrash) ? legacyTrash : [])
    : legacyTrash;
  if (!Array.isArray(trash)) trash = [];
  purgeExpiredTrash(false);

  const now = new Date();

  month = new Date(
    now.getFullYear(),
    now.getMonth(),
    1
  );

  const savedTheme = localStorage.getItem(THEME_KEY) || "system";
  applyTheme(resolveAppearanceMode(savedTheme));
  if ($("appearanceModeSetting")) $("appearanceModeSetting").value = ["system", "light", "dark"].includes(savedTheme) ? savedTheme : "system";
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
    if ((localStorage.getItem(THEME_KEY) || "system") === "system") applyTheme(resolveAppearanceMode("system"));
  });
  applyReaderTheme(localStorage.getItem(READER_THEME_KEY) || "dusk");
  window.DiaryFontManager?.init();
  activeEditorFont = window.DiaryFontManager?.getRole("body") || "LXGW WenKai";
  renderFontRoleSettings();
  renderFontGrid();
  document.addEventListener("selectionchange", captureEditorSelection);
  $("content")?.addEventListener("paste", event => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") || "";
    insertTextAtEditorSelection(text);
  });
  $("content")?.addEventListener("click", event => {
    if (!event.target.closest("figure.inline-image-block")) deselectInlineImages();
  });
  document.addEventListener("keydown", event => {
    if (!selectedInlineImageId || !["Delete", "Backspace"].includes(event.key)) return;
    if (!$("write")?.classList.contains("active")) return;
    const figure = $("content")?.querySelector(`figure.inline-image-block[data-asset-id="${CSS.escape(selectedInlineImageId)}"]`);
    if (!figure) return;
    event.preventDefault();
    removeInlineImage(selectedInlineImageId, figure);
  });
  $("editorMoreTools")?.addEventListener("toggle", event => {
    const opened = Boolean(event.currentTarget.open);
    document.body.classList.toggle("editor-tools-open", opened);
    if (opened) activateEditorToolControls();
  });

  fillEditor({
    title: "",
    content: "",
    date: localDateKey(),
    weather: "",
    mood: "🙂 开心",
    tags: []
  });

  renderHome();
  setupNavigationHistory();
  window.PetManager?.init();
  window.PetStreak?.init?.();
  window.PetManager?.updateLevel(diaries);
  await applyCustomAvatar();
  await applyProfileAvatar();
}

let readerTouchStartX = null;
$("reader")?.addEventListener("touchstart", event => {
  readerTouchStartX = event.touches?.[0]?.clientX ?? null;
}, { passive: true });
$("reader")?.addEventListener("touchend", event => {
  if (readerTouchStartX === null) return;
  const endX = event.changedTouches?.[0]?.clientX ?? readerTouchStartX;
  const distance = endX - readerTouchStartX;
  readerTouchStartX = null;
  if (Math.abs(distance) < 70) return;
  openAdjacentDiary(distance > 0 ? -1 : 1);
}, { passive: true });

function flushEditorDraft() {
  if (editorDirty && $("write")?.classList.contains("active")) saveDraftNow(false);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushEditorDraft();
});
window.addEventListener("pagehide", event => {
  flushEditorDraft();
  if (event.persisted) return;
  if (profileAvatarObjectUrl) URL.revokeObjectURL(profileAvatarObjectUrl);
  window.PetManager?.pause();
});
document.addEventListener("keydown", event => {
  if (event.isComposing || !$("write")?.classList.contains("active")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!editorExitPromise) saveDraftNow(true);
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") closeUtilityModal();
});
$("utilityModal")?.addEventListener("click", event => {
  if (event.target === $("utilityModal")) closeUtilityModal();
});

init();
