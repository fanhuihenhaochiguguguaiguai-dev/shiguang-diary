(function () {
  "use strict";
  if (window.ShiguangWritingAssistant) return;

  const CONSENT_KEY = "shiguang-ai-writing-consent-session-v1";
  const ACTIONS = Object.freeze({
    title: { name: "推荐标题", instruction: "根据原文推荐一个准确、克制、有日记感的中文标题。只输出一个标题，不加引号、不解释。", apply: "title" },
    opening: { name: "提供开头", instruction: "根据已有信息写一段自然的日记开头，保留第一人称，不编造事实，控制在120字以内。", apply: "append" },
    organize: { name: "整理段落", instruction: "在不新增事实、不改变原意的前提下，整理段落顺序和衔接。只输出整理后的正文。", apply: "replace" },
    proofread: { name: "修正错别字", instruction: "只修正错别字、明显语病和标点，尽量保留用户原来的语气与表达。只输出修正后的正文。", apply: "replace" },
    polish: { name: "优化表达", instruction: "在不新增事实、不夸张情绪的前提下，让表达更清楚、自然、有层次。只输出优化后的正文。", apply: "replace" },
    formalize: { name: "口语转书面语", instruction: "将口语整理为自然的书面表达，保留用户的真实立场与语气，不写成公文。只输出整理后的正文。", apply: "replace" },
    summary: { name: "生成摘要", instruction: "基于原文生成一段80字以内的简短摘要，明确这是AI整理内容，不添加原文没有的结论。只输出摘要。", apply: "append" },
    tags: { name: "提取标签", instruction: "从原文提取3到8个真实相关的短标签，用中文逗号分隔，不加解释、不加井号。", apply: "tags" },
    questions: { name: "继续写作问题", instruction: "基于原文提出3个具体、温和、能帮助继续写下去的问题。不要诊断，不要说教。", apply: "append" },
    custom: { name: "自定义要求", instruction: "严格按照用户补充要求处理原文，不得编造事实。", apply: "append" }
  });

  const state = { root: null, output: null, currentText: "", currentAction: "title", currentScope: "full", controller: null, generating: false, undo: null, initialized: false };
  const $ = id => document.getElementById(id);
  const bridge = () => window.DiaryAppBridge;
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

  function createUI() {
    if ($("aiWritingRoot")) { state.root = $("aiWritingRoot"); state.output = $("aiWritingOutput"); return; }
    const root = document.createElement("div");
    root.id = "aiWritingRoot";
    root.className = "ai-writing-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="ai-writing-mask" data-ai-writing-close></div>
      <section class="ai-writing-panel" role="dialog" aria-modal="true" aria-labelledby="aiWritingTitle">
        <header><button type="button" data-ai-writing-close>取消</button><div><strong id="aiWritingTitle">日记 AI 写作助手</strong><span id="aiWritingMode">需要配置真实在线 AI</span></div><button id="aiWritingStop" type="button" hidden>停止</button></header>
        <div class="ai-writing-controls">
          <label>功能<select id="aiWritingAction">${Object.entries(ACTIONS).map(([id,item]) => `<option value="${id}">${esc(item.name)}</option>`).join("")}</select></label>
          <label>处理范围<select id="aiWritingScope"><option value="full">整篇草稿</option><option value="selection">当前选中文字</option></select></label>
          <label class="ai-writing-custom" id="aiWritingCustomWrap">补充要求<textarea id="aiWritingCustom" rows="2" maxlength="800" placeholder="例如：保持更克制的语气，保留我的原句……"></textarea></label>
          <p id="aiWritingSourceInfo">打开时会读取当前编辑器内容；不会读取其他日记。</p>
          <button class="ai-writing-generate" id="aiWritingGenerate" type="button">生成预览</button>
        </div>
        <section class="ai-writing-preview">
          <div class="ai-writing-preview-head"><strong>生成预览</strong><span id="aiWritingStatus">尚未生成</span></div>
          <div id="aiWritingOutput" tabindex="0">AI 结果会显示在这里，未经确认不会修改日记。</div>
        </section>
        <footer class="ai-writing-actions">
          <button id="aiWritingCopy" type="button" disabled>复制</button>
          <button id="aiWritingAppend" type="button" disabled>添加到末尾</button>
          <button id="aiWritingApply" type="button" disabled>按功能应用</button>
          <button id="aiWritingUndo" type="button" disabled>撤销本次应用</button>
        </footer>
      </section>`;
    document.body.appendChild(root);
    state.root = root; state.output = $("aiWritingOutput");
    bindUI();
  }

  function bindUI() {
    state.root.addEventListener("click", event => { if (event.target.closest("[data-ai-writing-close]")) close(); });
    $("aiWritingAction").addEventListener("change", event => { state.currentAction = event.target.value; syncActionUI(); });
    $("aiWritingScope").addEventListener("change", event => { state.currentScope = event.target.value; syncSourceInfo(); });
    $("aiWritingGenerate").addEventListener("click", generate);
    $("aiWritingStop").addEventListener("click", stop);
    $("aiWritingCopy").addEventListener("click", copyOutput);
    $("aiWritingAppend").addEventListener("click", () => apply("append"));
    $("aiWritingApply").addEventListener("click", () => apply("smart"));
    $("aiWritingUndo").addEventListener("click", undo);
  }

  function isConfigured() {
    const client = window.ShiguangPetAIClient;
    return Boolean(client?.isConfigured?.(client.loadConfig?.()));
  }

  function syncActionUI() {
    const action = ACTIONS[state.currentAction] || ACTIONS.title;
    $("aiWritingCustomWrap").classList.toggle("is-emphasized", state.currentAction === "custom");
    $("aiWritingApply").textContent = action.apply === "title" ? "应用为标题" : action.apply === "tags" ? "应用为标签" : action.apply === "replace" ? "替换所选范围" : "添加到日记";
    syncSourceInfo();
  }

  function getSnapshot() { return bridge()?.getEditorSnapshot?.() || null; }
  function sourceText(snapshot) {
    if (!snapshot) return "";
    if (state.currentScope === "selection" && snapshot.selectedText.trim()) return snapshot.selectedText.trim();
    return String(snapshot.content || "").trim();
  }
  function syncSourceInfo() {
    const snapshot = getSnapshot();
    const selected = snapshot?.selectedText?.trim() || "";
    if (state.currentScope === "selection" && !selected) {
      $("aiWritingSourceInfo").textContent = "当前没有有效选中文字，生成时会自动改用整篇草稿。";
    } else {
      const length = sourceText(snapshot).length;
      $("aiWritingSourceInfo").textContent = `${state.currentScope === "selection" && selected ? "选中文字" : "整篇草稿"}约 ${length} 字；不会读取其他日记。`;
    }
  }

  async function ensureConsent() {
    if (sessionStorage.getItem(CONSENT_KEY) === "1") return true;
    const message = "本次会把当前编辑器中的文字发送到你配置的 AI 接口，用于生成写作预览。不会发送其他历史日记、头像或背景图片。是否继续？";
    const okay = window.AppDialog?.confirm ? await window.AppDialog.confirm(message, { title: "发送当前草稿", confirmText: "允许本次会话" }) : window.confirm(message);
    if (okay === false) return false;
    sessionStorage.setItem(CONSENT_KEY, "1");
    return true;
  }

  function buildPrompt(snapshot, text) {
    const action = ACTIONS[state.currentAction] || ACTIONS.title;
    const custom = String($("aiWritingCustom").value || "").trim();
    return [
      `写作任务：${action.name}`,
      action.instruction,
      custom ? `用户补充要求：${custom}` : "",
      `日记标题：${snapshot.title || "未填写"}`,
      `日期：${snapshot.date || "未记录"}`,
      `心情：${snapshot.mood || "未记录"}`,
      `天气：${snapshot.weather || "未记录"}`,
      `标签：${(snapshot.tags || []).join("、") || "无"}`,
      "【用户草稿开始】", text || "（当前正文为空）", "【用户草稿结束】",
      "只输出任务要求的结果，不要声称已自动修改日记。"
    ].filter(Boolean).join("\n");
  }

  async function generate() {
    if (state.generating) return;
    if (!isConfigured()) {
      $("aiWritingStatus").textContent = "当前是基础本地模式";
      state.output.textContent = "未配置真实 AI 接口，因此不会生成虚假的智能结果。请先在“桌宠与 AI”中配置接口。";
      window.PetChat?.openManager?.();
      return;
    }
    const snapshot = getSnapshot();
    if (!snapshot) return bridge()?.notify?.("请先进入日记编辑页");
    let text = sourceText(snapshot);
    if (!text && !["opening", "title"].includes(state.currentAction)) return bridge()?.notify?.("当前草稿为空，先写一点内容再使用这个功能");
    if (!await ensureConsent()) return;
    text = text.slice(0, 16000);
    state.generating = true; state.currentText = ""; state.controller = new AbortController();
    setBusy(true); state.output.textContent = ""; $("aiWritingStatus").textContent = "正在生成真实预览……";
    window.PetManager?.playAction?.("calm", { silent: true });
    try {
      const profile = window.ProfileCenter?.getProfile?.() || {};
      const memoryService = window.ShiguangMemoryService;
      const result = await window.ShiguangPetAIClient.requestStream({
        userText: buildPrompt(snapshot, text),
        recentMessages: [],
        currentDiary: null,
        memories: memoryService?.getEnabled?.() ? memoryService.list?.().slice(0, 12) : [],
        profile: { nickname: profile.nickname || "未设置", callName: profile.petCallName || profile.nickname || "你" },
        currentView: "write",
        mode: "writing"
      }, {
        signal: state.controller.signal,
        onDelta(_delta, accumulated) { state.currentText = accumulated; state.output.textContent = accumulated; $("aiWritingStatus").textContent = `正在生成 · ${accumulated.length} 字`; }
      });
      state.currentText = result.text || state.currentText;
      state.output.textContent = state.currentText;
      $("aiWritingStatus").textContent = `生成完成 · ${state.currentText.length} 字`;
      setResultEnabled(Boolean(state.currentText.trim()));
      window.PetManager?.playAction?.("happy", { silent: true, duration: 900 });
    } catch (error) {
      if (error?.name === "AbortError") {
        state.currentText = error.partialText || state.currentText;
        state.output.textContent = state.currentText || "已停止，尚未生成可保留的内容。";
        $("aiWritingStatus").textContent = state.currentText ? "已停止，保留已生成部分" : "已停止";
        setResultEnabled(Boolean(state.currentText.trim()));
      } else {
        state.output.textContent = `生成失败：${String(error?.message || error).replace(/Bearer\s+\S+/gi, "[已隐藏密钥]")}`;
        $("aiWritingStatus").textContent = "生成失败，可重试";
        setResultEnabled(false);
      }
    } finally { state.generating = false; state.controller = null; setBusy(false); window.PetManager?.playAction?.("idle", { silent: true }); }
  }

  function setBusy(busy) {
    $("aiWritingGenerate").disabled = busy;
    $("aiWritingStop").hidden = !busy;
    $("aiWritingAction").disabled = busy; $("aiWritingScope").disabled = busy;
  }
  function setResultEnabled(enabled) { ["aiWritingCopy", "aiWritingAppend", "aiWritingApply"].forEach(id => { $(id).disabled = !enabled; }); }
  function stop() { if (state.generating) state.controller?.abort(new DOMException("用户停止生成", "AbortError")); }
  async function copyOutput() {
    if (!state.currentText.trim()) return;
    try { await navigator.clipboard.writeText(state.currentText); } catch (_) { const area = document.createElement("textarea"); area.value = state.currentText; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove(); }
    bridge()?.notify?.("写作预览已复制");
  }

  async function apply(kind) {
    if (!state.currentText.trim()) return;
    const snapshot = getSnapshot();
    if (!snapshot) return;
    const action = ACTIONS[state.currentAction] || ACTIONS.title;
    let operation = kind === "append" ? "append" : action.apply;
    if (operation === "replace") operation = state.currentScope === "selection" && snapshot.selectedText.trim() ? "replace-selection" : "replace-body";
    if (operation === "replace-body") {
      const okay = window.AppDialog?.confirm ? await window.AppDialog.confirm("这会在编辑器中替换当前正文，但不会自动完成保存。确认后仍可使用“撤销本次应用”。", { title: "替换正文预览", confirmText: "替换" }) : window.confirm("替换当前正文？");
      if (okay === false) return;
    }
    state.undo = snapshot;
    const applied = bridge()?.applyWritingAssistantResult?.(state.currentText, operation);
    if (!applied) return bridge()?.notify?.("当前无法应用，请确认仍在编辑页");
    $("aiWritingUndo").disabled = false;
    bridge()?.notify?.("已应用到编辑器，请检查后再完成保存");
  }

  function undo() {
    if (!state.undo) return;
    bridge()?.applyWritingAssistantResult?.(state.undo.content || "", "replace-body");
    bridge()?.applyWritingAssistantResult?.(state.undo.title || "", "title");
    bridge()?.applyWritingAssistantResult?.((state.undo.tags || []).join(", "), "tags");
    state.undo = null; $("aiWritingUndo").disabled = true; bridge()?.notify?.("已恢复使用 AI 前的标题、正文和标签");
  }

  function open() {
    init();
    if (bridge()?.getCurrentView?.() !== "write") return bridge()?.notify?.("请先进入日记编辑页");
    bridge()?.captureEditorSelection?.();
    state.root.classList.add("is-open"); state.root.setAttribute("aria-hidden", "false"); document.body.classList.add("ai-writing-open");
    state.currentText = ""; state.output.textContent = "AI 结果会显示在这里，未经确认不会修改日记。"; setResultEnabled(false); syncActionUI();
    const config = window.ShiguangPetAIClient?.loadConfig?.() || {};
    $("aiWritingMode").textContent = isConfigured() ? `在线 AI · ${config.model || "已配置模型"}` : "基础本地模式不生成智能结果";
  }
  function close() { if (state.generating) stop(); state.root?.classList.remove("is-open"); state.root?.setAttribute("aria-hidden", "true"); document.body.classList.remove("ai-writing-open"); }
  function init() {
    if (state.initialized) return; state.initialized = true; createUI();
    $("aiWritingAssistantOpen")?.addEventListener("click", open);
  }

  window.ShiguangWritingAssistant = Object.freeze({ init, open, close, stop });
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
