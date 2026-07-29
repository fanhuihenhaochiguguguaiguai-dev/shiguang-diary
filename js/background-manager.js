(function () {
  "use strict";
  if (window.ShiguangBackgroundManager) return;

  const KEY = "shiguang-custom-backgrounds-v1";
  const TARGETS = ["home", "reader", "editor"];
  const TARGET_NAMES = { all: "全部页面", home: "首页与列表", reader: "日记阅读页", editor: "日记编辑页" };
  const DEFAULT_ITEM = Object.freeze({ enabled: false, assetKey: "", originalKey: "", opacity: 1, overlay: "auto", overlayStrength: .28, textTone: "auto", updatedAt: "" });
  const state = {
    config: null, root: null, canvas: null, ctx: null, selected: "all", sourceImage: null, sourceBlob: null,
    transform: { zoom: 1, panX: 0, panY: 0, rotate: 0, brightness: 1, blur: 0, saturation: 1 },
    dragging: false, dragStart: null, objectUrls: new Map(), initialized: false
  };
  const $ = id => document.getElementById(id);
  const now = () => new Date().toISOString();
  function safeParse(value, fallback) { try { return JSON.parse(value); } catch (_) { return fallback; } }
  function normalizeItem(item = {}) {
    return {
      ...DEFAULT_ITEM, ...(item && typeof item === "object" ? item : {}),
      enabled: Boolean(item.enabled), opacity: Math.max(.15, Math.min(1, Number(item.opacity) || 1)),
      overlay: ["auto", "dark", "light", "none"].includes(item.overlay) ? item.overlay : "auto",
      overlayStrength: Math.max(0, Math.min(.8, Number(item.overlayStrength) || 0)),
      textTone: ["auto", "dark", "light"].includes(item.textTone) ? item.textTone : "auto"
    };
  }
  function normalizeConfig(raw) {
    const config = raw && typeof raw === "object" ? raw : {};
    return { version: 1, targets: Object.fromEntries(TARGETS.map(target => [target, normalizeItem(config.targets?.[target] || {})])) };
  }
  function loadConfig() { state.config = normalizeConfig(safeParse(localStorage.getItem(KEY), {})); return state.config; }
  function saveConfig() {
    try { localStorage.setItem(KEY, JSON.stringify(state.config)); return true; }
    catch (_) { window.DiaryAppBridge?.notify?.("背景设置保存失败，请检查本机存储空间"); return false; }
  }
  function assetKey(target) { return `custom-background-${target}`; }
  function originalKey(target) { return `custom-background-original-${target}`; }
  function revokeUrl(target) { const url = state.objectUrls.get(target); if (url) URL.revokeObjectURL(url); state.objectUrls.delete(target); }

  function ensureLayers() {
    let home = $("customBgHomeLayer");
    if (!home) {
      home = document.createElement("div"); home.id = "customBgHomeLayer"; home.className = "custom-background-layer custom-background-home";
      home.innerHTML = '<span class="custom-background-overlay"></span>'; document.body.prepend(home);
    }
    const readerScene = document.querySelector(".reader-scene");
    if (readerScene && !$("customBgReaderLayer")) {
      const layer = document.createElement("div"); layer.id = "customBgReaderLayer"; layer.className = "custom-background-layer custom-background-reader"; layer.innerHTML = '<span class="custom-background-overlay"></span>'; readerScene.prepend(layer);
    }
    const write = $("write");
    if (write && !$("customBgEditorLayer")) {
      const layer = document.createElement("div"); layer.id = "customBgEditorLayer"; layer.className = "custom-background-layer custom-background-editor"; layer.innerHTML = '<span class="custom-background-overlay"></span>'; write.prepend(layer);
    }
  }
  function layerFor(target) { return $(`customBg${target[0].toUpperCase()}${target.slice(1)}Layer`); }
  async function applyTarget(target) {
    ensureLayers();
    const item = state.config.targets[target];
    const layer = layerFor(target);
    if (!layer) return;
    revokeUrl(target);
    layer.classList.remove("is-active");
    layer.style.removeProperty("background-image");
    document.documentElement.removeAttribute(`data-custom-bg-${target}`);
    document.documentElement.removeAttribute(`data-custom-tone-${target}`);
    if (!item.enabled || !item.assetKey) return;
    try {
      const blob = await window.getAsset?.(item.assetKey);
      if (!blob) throw new Error("背景文件不存在");
      const url = URL.createObjectURL(blob);
      state.objectUrls.set(target, url);
      layer.style.backgroundImage = `url("${url}")`;
      layer.style.opacity = String(item.opacity);
      const overlay = layer.querySelector(".custom-background-overlay");
      const tone = resolveTone(item, blob);
      const overlayMode = item.overlay === "auto" ? (tone === "light" ? "dark" : "light") : item.overlay;
      overlay.dataset.mode = overlayMode;
      overlay.style.opacity = String(item.overlayStrength);
      layer.classList.add("is-active");
      document.documentElement.setAttribute(`data-custom-bg-${target}`, "1");
      document.documentElement.setAttribute(`data-custom-tone-${target}`, item.textTone === "auto" ? tone : item.textTone);
    } catch (error) {
      console.warn("custom background load failed", target, error);
      window.DiaryAppBridge?.notify?.(`${TARGET_NAMES[target]}自定义背景读取失败，已回退内置主题`);
    }
  }
  function resolveTone(item) {
    if (item.textTone !== "auto") return item.textTone;
    return item.averageLuminance !== undefined && Number(item.averageLuminance) < .46 ? "light" : "dark";
  }
  async function applyAll() { await Promise.all(TARGETS.map(applyTarget)); }

  function createUI() {
    if ($("customBackgroundRoot")) { state.root = $("customBackgroundRoot"); return; }
    const root = document.createElement("div");
    root.id = "customBackgroundRoot";
    root.className = "custom-background-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="custom-background-mask" data-bg-close></div>
      <section class="custom-background-panel" role="dialog" aria-modal="true" aria-labelledby="customBgTitle">
        <header><button type="button" data-bg-close>取消</button><div><strong id="customBgTitle">自定义背景</strong><span>图片只保存在本机，不会自动上传</span></div><button id="customBgSave" type="button">应用</button></header>
        <div class="custom-bg-targets" id="customBgTargets">${Object.entries(TARGET_NAMES).map(([id, name]) => `<button type="button" data-bg-target="${id}" class="${id === "all" ? "is-active" : ""}">${name}</button>`).join("")}</div>
        <div class="custom-bg-stage"><canvas id="customBgCanvas" width="420" height="700"></canvas><div class="custom-bg-empty" id="customBgEmpty"><b>选择一张本地图片</b><span>支持 JPG、PNG 和 WebP；保存时会压缩为适合手机的 WebP。</span></div></div>
        <div class="custom-bg-import"><label>选择图片<input id="customBgFile" type="file" accept="image/jpeg,image/png,image/webp"></label><button id="customBgLoadSaved" type="button">载入当前背景</button><button id="customBgDelete" type="button">恢复默认</button></div>
        <div class="custom-bg-controls">
          <label>缩放<input id="customBgZoom" type="range" min="0.7" max="3" step="0.01" value="1"></label>
          <label>旋转<input id="customBgRotate" type="range" min="-180" max="180" step="1" value="0"></label>
          <label>亮度<input id="customBgBrightness" type="range" min="0.45" max="1.55" step="0.01" value="1"></label>
          <label>饱和度<input id="customBgSaturation" type="range" min="0" max="1.8" step="0.01" value="1"></label>
          <label>模糊<input id="customBgBlur" type="range" min="0" max="18" step="0.5" value="0"></label>
          <label>背景透明度<input id="customBgOpacity" type="range" min="0.2" max="1" step="0.01" value="1"></label>
          <label>遮罩<select id="customBgOverlay"><option value="auto">自动保护正文</option><option value="dark">深色遮罩</option><option value="light">浅色遮罩</option><option value="none">不使用遮罩</option></select></label>
          <label>遮罩强度<input id="customBgOverlayStrength" type="range" min="0" max="0.8" step="0.01" value="0.28"></label>
          <label>文字颜色<select id="customBgTextTone"><option value="auto">自动判断</option><option value="dark">深色文字</option><option value="light">浅色文字</option></select></label>
        </div>
        <div class="custom-bg-actions"><button id="customBgResetImage" type="button">恢复原图效果</button><span id="customBgStatus">拖动图片可以调整位置，所有变化都会实时预览。</span></div>
      </section>`;
    document.body.appendChild(root);
    state.root = root; state.canvas = $("customBgCanvas"); state.ctx = state.canvas.getContext("2d", { alpha: false });
    bindUI();
  }
  function bindUI() {
    state.root.addEventListener("click", event => {
      if (event.target.closest("[data-bg-close]")) close();
      const target = event.target.closest("[data-bg-target]")?.dataset.bgTarget;
      if (target) selectTarget(target);
    });
    $("customBgFile").addEventListener("change", event => importFile(event.target.files?.[0]));
    $("customBgLoadSaved").addEventListener("click", loadSavedForSelected);
    $("customBgDelete").addEventListener("click", removeSelected);
    $("customBgSave").addEventListener("click", saveSelected);
    $("customBgResetImage").addEventListener("click", resetTransform);
    const ranges = ["Zoom", "Rotate", "Brightness", "Saturation", "Blur"];
    ranges.forEach(name => $("customBg" + name).addEventListener("input", syncTransformFromUI));
    ["customBgOpacity", "customBgOverlay", "customBgOverlayStrength", "customBgTextTone"].forEach(id => $(id).addEventListener("input", drawPreview));
    state.canvas.addEventListener("pointerdown", event => {
      if (!state.sourceImage) return;
      state.dragging = true; state.canvas.setPointerCapture(event.pointerId);
      state.dragStart = { x: event.clientX, y: event.clientY, panX: state.transform.panX, panY: state.transform.panY };
    });
    state.canvas.addEventListener("pointermove", event => {
      if (!state.dragging || !state.dragStart) return;
      const rect = state.canvas.getBoundingClientRect();
      state.transform.panX = state.dragStart.panX + (event.clientX - state.dragStart.x) * state.canvas.width / rect.width;
      state.transform.panY = state.dragStart.panY + (event.clientY - state.dragStart.y) * state.canvas.height / rect.height;
      drawPreview();
    });
    const stop = event => { state.dragging = false; state.dragStart = null; try { state.canvas.releasePointerCapture(event.pointerId); } catch (_) {} };
    state.canvas.addEventListener("pointerup", stop); state.canvas.addEventListener("pointercancel", stop);
  }
  function selectTarget(target) {
    if (!["all", ...TARGETS].includes(target)) return;
    state.selected = target;
    state.root.querySelectorAll("[data-bg-target]").forEach(button => button.classList.toggle("is-active", button.dataset.bgTarget === target));
    state.sourceImage = null; state.sourceBlob = null; resetTransform(false); drawPreview();
    $("customBgStatus").textContent = `当前设置：${TARGET_NAMES[target]}。选择新图片，或载入当前已保存背景。`;
  }
  function resetTransform(redraw = true) {
    state.transform = { zoom: 1, panX: 0, panY: 0, rotate: 0, brightness: 1, blur: 0, saturation: 1 };
    $("customBgZoom").value = "1"; $("customBgRotate").value = "0"; $("customBgBrightness").value = "1"; $("customBgSaturation").value = "1"; $("customBgBlur").value = "0";
    if (redraw) drawPreview();
  }
  function syncTransformFromUI() {
    state.transform.zoom = Number($("customBgZoom").value); state.transform.rotate = Number($("customBgRotate").value);
    state.transform.brightness = Number($("customBgBrightness").value); state.transform.saturation = Number($("customBgSaturation").value); state.transform.blur = Number($("customBgBlur").value);
    drawPreview();
  }
  async function importFile(file) {
    $("customBgFile").value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return window.DiaryAppBridge?.notify?.("请选择 JPG、PNG 或 WebP 图片");
    if (file.size > 30 * 1024 * 1024) return window.DiaryAppBridge?.notify?.("图片超过 30 MB，请先压缩后再导入");
    try {
      const image = await blobToImage(file);
      state.sourceImage = image; state.sourceBlob = file; resetTransform(false); drawPreview();
      $("customBgEmpty").hidden = true; $("customBgStatus").textContent = `已读取 ${file.name}，拖动、缩放和旋转后点击“应用”。`;
    } catch (error) { window.DiaryAppBridge?.notify?.(`图片读取失败：${error.message || "文件损坏"}`); }
  }
  function blobToImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob); const image = new Image(); image.decoding = "async";
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("无法解析图片")); };
      image.src = url;
    });
  }
  function drawImage(ctx, canvas, image, transform) {
    const rotation = (transform.rotate || 0) * Math.PI / 180;
    const rotated = Math.abs(Math.sin(rotation));
    const rotatedCos = Math.abs(Math.cos(rotation));
    const fitW = canvas.width / Math.max(1, image.width * rotatedCos + image.height * rotated);
    const fitH = canvas.height / Math.max(1, image.width * rotated + image.height * rotatedCos);
    const scale = Math.max(fitW, fitH) * transform.zoom;
    ctx.save();
    ctx.translate(canvas.width / 2 + transform.panX, canvas.height / 2 + transform.panY);
    ctx.rotate(rotation); ctx.scale(scale, scale);
    ctx.drawImage(image, -image.width / 2, -image.height / 2);
    ctx.restore();
  }
  function previewOverlayColor(luminance) {
    const mode = $("customBgOverlay").value;
    if (mode === "none") return null;
    if (mode === "dark" || (mode === "auto" && luminance > .48)) return `rgba(15,20,18,${$("customBgOverlayStrength").value})`;
    return `rgba(255,251,241,${$("customBgOverlayStrength").value})`;
  }
  function drawPreview() {
    if (!state.ctx || !state.canvas) return;
    const ctx = state.ctx; const canvas = state.canvas;
    ctx.save(); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = "#e8e5dc"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (state.sourceImage) {
      ctx.filter = `brightness(${state.transform.brightness}) saturate(${state.transform.saturation}) blur(${state.transform.blur}px)`;
      drawImage(ctx, canvas, state.sourceImage, state.transform); ctx.filter = "none";
      const lum = sampleLuminance(canvas);
      const overlay = previewOverlayColor(lum); if (overlay) { ctx.fillStyle = overlay; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      $("customBgEmpty").hidden = true;
    } else $("customBgEmpty").hidden = false;
    ctx.restore();
    state.canvas.style.opacity = $("customBgOpacity")?.value || "1";
  }
  function sampleLuminance(canvas) {
    try {
      const data = state.ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let total = 0, count = 0;
      const step = Math.max(4, Math.floor(data.length / 1600 / 4) * 4);
      for (let i = 0; i < data.length; i += step) { total += (.2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]) / 255; count += 1; }
      return count ? total / count : .5;
    } catch (_) { return .5; }
  }
  async function renderProcessedBlob() {
    if (!state.sourceImage) throw new Error("请先选择背景图片");
    const portrait = matchMedia("(orientation: portrait)").matches;
    const canvas = document.createElement("canvas"); canvas.width = portrait ? 1080 : 1920; canvas.height = portrait ? 1920 : 1080;
    const ctx = canvas.getContext("2d", { alpha: false }); ctx.fillStyle = "#e8e5dc"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const scaleX = canvas.width / state.canvas.width; const scaleY = canvas.height / state.canvas.height;
    const transform = { ...state.transform, panX: state.transform.panX * scaleX, panY: state.transform.panY * scaleY, blur: state.transform.blur * Math.max(scaleX, scaleY) };
    ctx.filter = `brightness(${transform.brightness}) saturate(${transform.saturation}) blur(${transform.blur}px)`;
    drawImage(ctx, canvas, state.sourceImage, transform); ctx.filter = "none";
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("背景压缩失败")), "image/webp", .84));
  }
  async function compressOriginal(blob) {
    const image = await blobToImage(blob);
    const max = 2400; const ratio = Math.min(1, max / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas"); canvas.width = Math.round(image.width * ratio); canvas.height = Math.round(image.height * ratio);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error("原图压缩失败")), "image/webp", .88));
  }
  async function saveSelected() {
    if (!state.sourceImage || !state.sourceBlob) return window.DiaryAppBridge?.notify?.("请先选择或载入一张背景图片");
    const button = $("customBgSave"); button.disabled = true; $("customBgStatus").textContent = "正在压缩并保存背景……";
    try {
      const processed = await renderProcessedBlob(); const original = await compressOriginal(state.sourceBlob);
      const targets = state.selected === "all" ? TARGETS : [state.selected];
      const lum = sampleLuminance(state.canvas);
      for (const target of targets) {
        await window.putAsset(assetKey(target), processed); await window.putAsset(originalKey(target), original);
        state.config.targets[target] = normalizeItem({
          enabled: true, assetKey: assetKey(target), originalKey: originalKey(target), opacity: Number($("customBgOpacity").value),
          overlay: $("customBgOverlay").value, overlayStrength: Number($("customBgOverlayStrength").value), textTone: $("customBgTextTone").value,
          averageLuminance: lum, updatedAt: now()
        });
      }
      saveConfig(); await applyAll(); window.DiaryAppBridge?.notify?.(`已应用到${TARGET_NAMES[state.selected]}`); close();
    } catch (error) { $("customBgStatus").textContent = error.message || "背景保存失败"; window.DiaryAppBridge?.notify?.(`背景保存失败：${error.message || "存储空间不足"}`); }
    finally { button.disabled = false; }
  }
  async function loadSavedForSelected() {
    const target = state.selected === "all" ? "home" : state.selected;
    const item = state.config.targets[target];
    if (!item.originalKey) return window.DiaryAppBridge?.notify?.("当前页面还没有保存自定义背景");
    try {
      const blob = await window.getAsset(item.originalKey); if (!blob) throw new Error("原图不存在");
      state.sourceBlob = blob; state.sourceImage = await blobToImage(blob); resetTransform(false);
      $("customBgOpacity").value = item.opacity; $("customBgOverlay").value = item.overlay; $("customBgOverlayStrength").value = item.overlayStrength; $("customBgTextTone").value = item.textTone;
      drawPreview(); $("customBgStatus").textContent = `已载入${TARGET_NAMES[target]}的当前背景，可以重新裁剪后保存。`;
    } catch (error) { window.DiaryAppBridge?.notify?.(`背景载入失败：${error.message}`); }
  }
  async function removeSelected() {
    const targets = state.selected === "all" ? TARGETS : [state.selected];
    const okay = window.AppDialog?.confirm ? await window.AppDialog.confirm(`恢复${TARGET_NAMES[state.selected]}的内置主题？只删除自定义背景，不会影响日记图片。`, { title: "恢复默认背景", confirmText: "恢复" }) : window.confirm("恢复默认背景？");
    if (okay === false) return;
    for (const target of targets) {
      const item = state.config.targets[target];
      if (item.assetKey) await window.deleteAsset?.(item.assetKey).catch(() => {});
      if (item.originalKey) await window.deleteAsset?.(item.originalKey).catch(() => {});
      state.config.targets[target] = normalizeItem({});
    }
    saveConfig(); await applyAll(); state.sourceImage = null; state.sourceBlob = null; drawPreview(); window.DiaryAppBridge?.notify?.("已恢复内置背景");
  }
  function open(target = "all") { init(); selectTarget(target); state.root.classList.add("is-open"); state.root.setAttribute("aria-hidden", "false"); document.body.classList.add("custom-background-open"); }
  function close() { state.root?.classList.remove("is-open"); state.root?.setAttribute("aria-hidden", "true"); document.body.classList.remove("custom-background-open"); }
  async function init() {
    if (state.initialized) return; state.initialized = true; loadConfig(); createUI(); ensureLayers();
    $("customBackgroundOpen")?.addEventListener("click", () => open("all"));
    await applyAll();
    window.addEventListener("pagehide", () => TARGETS.forEach(revokeUrl));
  }

  window.ShiguangBackgroundManager = Object.freeze({ init, open, close, applyAll, getConfig: () => normalizeConfig(state.config), remove: removeSelected });
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
