(function () {
  "use strict";
  if (window.ShiguangMemoryService) return;

  const KEY = "shiguang-pet-memory-v1";
  const MAX_ITEMS = 80;
  const DEFAULT_DATA = Object.freeze({ version: 1, enabled: false, items: [] });
  const state = { data: null, root: null, initialized: false };
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const uid = () => `memory-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const now = () => new Date().toISOString();

  function safeParse(value, fallback) { try { return JSON.parse(value); } catch (_) { return fallback; } }
  function normalizeItem(item = {}) {
    return {
      id: String(item.id || uid()),
      text: String(item.text || "").trim().slice(0, 500),
      category: ["称呼", "偏好", "目标", "人物", "主题", "避免事项", "其他"].includes(item.category) ? item.category : "其他",
      createdAt: item.createdAt || now(),
      updatedAt: item.updatedAt || item.createdAt || now()
    };
  }
  function normalize(data) {
    const value = data && typeof data === "object" ? data : {};
    return {
      version: 1,
      enabled: Boolean(value.enabled),
      items: Array.isArray(value.items) ? value.items.map(normalizeItem).filter(item => item.text).slice(-MAX_ITEMS) : []
    };
  }
  function load() {
    state.data = normalize(safeParse(localStorage.getItem(KEY), DEFAULT_DATA));
    return state.data;
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state.data));
      window.dispatchEvent(new CustomEvent("shiguang:memory-changed", { detail: { enabled: state.data.enabled, count: state.data.items.length } }));
      return true;
    } catch (error) {
      window.DiaryAppBridge?.notify?.("长期记忆保存失败，但不会影响日记数据");
      return false;
    }
  }
  function list() { return [...state.data.items].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(item => ({ ...item })); }
  function add(text, category = "其他") {
    const clean = String(text || "").trim().slice(0, 500);
    if (!clean) throw new Error("记忆内容不能为空");
    const duplicate = state.data.items.find(item => item.text === clean);
    if (duplicate) return { ...duplicate };
    const item = normalizeItem({ text: clean, category });
    state.data.items.push(item);
    state.data.items = state.data.items.slice(-MAX_ITEMS);
    save(); render();
    return { ...item };
  }
  function update(id, patch = {}) {
    const item = state.data.items.find(entry => entry.id === id);
    if (!item) return null;
    if (patch.text !== undefined) item.text = String(patch.text || "").trim().slice(0, 500);
    if (patch.category !== undefined) item.category = normalizeItem({ category: patch.category }).category;
    item.updatedAt = now();
    if (!item.text) state.data.items = state.data.items.filter(entry => entry.id !== id);
    save(); render();
    return item ? { ...item } : null;
  }
  function remove(id) {
    const before = state.data.items.length;
    state.data.items = state.data.items.filter(item => item.id !== id);
    if (state.data.items.length !== before) { save(); render(); return true; }
    return false;
  }
  function clear() { state.data.items = []; save(); render(); }
  function setEnabled(value) { state.data.enabled = Boolean(value); save(); render(); return state.data.enabled; }
  function getEnabled() { return Boolean(state.data.enabled); }
  function buildContext(limit = 24) {
    if (!state.data.enabled) return [];
    return list().slice(0, Math.max(1, limit)).map(({ id, text, category, updatedAt }) => ({ id, text, category, updatedAt }));
  }

  function createUI() {
    if (document.getElementById("petMemoryRoot")) { state.root = document.getElementById("petMemoryRoot"); return; }
    const root = document.createElement("div");
    root.id = "petMemoryRoot";
    root.className = "pet-memory-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="pet-memory-mask" data-memory-close></div>
      <section class="pet-memory-panel" role="dialog" aria-modal="true" aria-labelledby="petMemoryTitle">
        <header><button type="button" data-memory-close>返回</button><div><strong id="petMemoryTitle">长期记忆</strong><span>只保存你明确要求记住的内容</span></div><button type="button" id="petMemoryClear">清空</button></header>
        <div class="pet-memory-permission"><div><b>允许长期记忆</b><span>关闭后不会保存新记忆，也不会向 AI 发送已保存记忆。</span></div><input id="petMemoryEnabled" type="checkbox"></div>
        <form id="petMemoryForm">
          <select id="petMemoryCategory"><option>称呼</option><option>偏好</option><option>目标</option><option>人物</option><option>主题</option><option>避免事项</option><option selected>其他</option></select>
          <textarea id="petMemoryText" maxlength="500" rows="3" placeholder="例如：请记住，我喜欢简洁、直接的回答。"></textarea>
          <button type="submit">保存这条记忆</button>
        </form>
        <p class="pet-memory-note">敏感内容默认不建议保存。删除记忆后，后续 AI 请求不会再附加该内容。</p>
        <div class="pet-memory-list" id="petMemoryList"></div>
      </section>`;
    document.body.appendChild(root);
    state.root = root;
    root.addEventListener("click", async event => {
      if (event.target.closest("[data-memory-close]")) close();
      const button = event.target.closest("[data-memory-action]");
      if (!button) return;
      const id = button.dataset.memoryId;
      const item = state.data.items.find(entry => entry.id === id);
      if (!item) return;
      if (button.dataset.memoryAction === "delete") {
        const okay = window.AppDialog?.confirm ? await window.AppDialog.confirm("只删除这一条长期记忆，不会删除聊天或日记。", { title: "删除记忆", confirmText: "删除", danger: true }) : window.confirm("删除这条记忆？");
        if (okay !== false) remove(id);
      }
      if (button.dataset.memoryAction === "edit") {
        const text = window.AppDialog?.prompt ? await window.AppDialog.prompt("修改这条记忆：", { title: "编辑记忆", label: "记忆内容", value: item.text, maxLength: 500 }) : window.prompt("修改记忆", item.text);
        if (text !== null) update(id, { text });
      }
    });
    root.querySelector("#petMemoryEnabled").addEventListener("change", event => setEnabled(event.target.checked));
    root.querySelector("#petMemoryForm").addEventListener("submit", event => {
      event.preventDefault();
      try {
        add(root.querySelector("#petMemoryText").value, root.querySelector("#petMemoryCategory").value);
        root.querySelector("#petMemoryText").value = "";
        window.DiaryAppBridge?.notify?.("已保存为长期记忆");
      } catch (error) { window.DiaryAppBridge?.notify?.(error.message || "保存失败"); }
    });
    root.querySelector("#petMemoryClear").addEventListener("click", async () => {
      if (!state.data.items.length) return;
      const okay = window.AppDialog?.confirm ? await window.AppDialog.confirm("清空全部长期记忆？聊天记录和日记不会受影响。", { title: "清空长期记忆", confirmText: "清空", danger: true }) : window.confirm("清空全部长期记忆？");
      if (okay !== false) clear();
    });
  }
  function render() {
    if (!state.root) return;
    state.root.querySelector("#petMemoryEnabled").checked = state.data.enabled;
    const listNode = state.root.querySelector("#petMemoryList");
    const items = list();
    listNode.innerHTML = items.length ? items.map(item => `
      <article data-memory-id="${esc(item.id)}"><div><span>${esc(item.category)}</span><time>${new Date(item.updatedAt).toLocaleDateString("zh-CN")}</time></div><p>${esc(item.text)}</p><footer><button type="button" data-memory-action="edit" data-memory-id="${esc(item.id)}">编辑</button><button type="button" data-memory-action="delete" data-memory-id="${esc(item.id)}">删除</button></footer></article>`).join("") : '<div class="pet-memory-empty">还没有长期记忆。只有你主动保存后，这里才会出现内容。</div>';
  }
  function open() { init(); state.root.classList.add("is-open"); state.root.setAttribute("aria-hidden", "false"); document.body.classList.add("pet-memory-open"); render(); }
  function close() { state.root?.classList.remove("is-open"); state.root?.setAttribute("aria-hidden", "true"); document.body.classList.remove("pet-memory-open"); }
  function init() { if (state.initialized) return; state.initialized = true; load(); createUI(); render(); }

  window.ShiguangMemoryService = Object.freeze({ init, open, close, list, add, update, remove, clear, setEnabled, getEnabled, buildContext });
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
