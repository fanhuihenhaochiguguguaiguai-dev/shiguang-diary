(function () {
  "use strict";
  if (window.FullscreenAIChat) return;

  const store = window.AIChatConversationStore;
  const api = window.DeepSeekProxyClient;
  const localChat = window.ShiguangLocalChat;
  const knowledgeSearch = window.ShiguangWebKnowledgeSearch;
  const markdown = window.ShiguangMarkdownRenderer;
  const voice = window.ShiguangVoiceService;
  const CHAT_MODE_KEY = "shiguang-chat-mode-v1";
  const OUTPUT_SETTINGS_KEY = "shiguang-chat-output-settings-v1";
  const DEFAULT_OUTPUT_SETTINGS = Object.freeze({
    maxTokens: 8192,
    contextChars: 160000,
    autoContinue: true,
    maxSegments: 16,
    webSearch: true,
    deepThinking: false
  });
  const VOICE_PRESETS = Object.freeze({
    gentle: { rate: 0.92, pitch: 1.08, volume: 0.95 },
    cool: { rate: 0.86, pitch: 0.82, volume: 0.9 }
  });
  const PROVIDER_UI = Object.freeze({
    deepseek: {
      label: "DeepSeek",
      url: "https://api.deepseek.com/chat/completions",
      models: [
        ["deepseek-v4-flash", "deepseek-v4-flash（推荐测试）"],
        ["deepseek-v4-pro", "deepseek-v4-pro"]
      ],
      note: "当前供应商：DeepSeek。用量和费用由 DeepSeek 账户承担。"
    },
    openrouter: {
      label: "OpenRouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      models: [["openrouter/free", "openrouter/free（免费模型自动路由）"]],
      note: "当前供应商：OpenRouter。免费模型有次数限制并可能自动更换，实际可用性以 OpenRouter 为准。",
      keyUrl: "https://openrouter.ai/keys",
      keyLink: "前往 OpenRouter 创建个人密钥"
    },
    github: {
      label: "GitHub Models",
      url: "https://models.github.ai/inference/chat/completions",
      models: [
        ["microsoft/Phi-4-mini-instruct", "Microsoft Phi-4 Mini（推荐）"],
        ["microsoft/Phi-4", "Microsoft Phi-4"]
      ],
      note: "当前供应商：GitHub Models。GitHub 账户有原型测试免费额度；需要 models: read 权限令牌，免费额度和限速以 GitHub 为准。",
      keyUrl: "https://github.com/settings/personal-access-tokens/new",
      keyLink: "前往 GitHub 创建仅限 Models 读取的令牌"
    }
  });
  const state = {
    initialized: false,
    opened: false,
    generating: false,
    root: null,
    list: null,
    input: null,
    controller: null,
    streamingId: "",
    streamingText: "",
    stickToBottom: true,
    renderFrame: 0,
    renderedText: "",
    lastScrollControlAt: 0,
    lastMarkdownRenderAt: 0,
    draftTimer: 0,
    lastSubmit: { text: "", at: 0 },
    pageScrollY: 0,
    speakingId: "",
    chatMode: "",
    outputSettings: { ...DEFAULT_OUTPUT_SETTINGS },
    service: { ok: false, configured: false, model: "deepseek-v4-flash" }
  };

  const $ = id => document.getElementById(id);

  function createUI() {
    const root = document.createElement("section");
    root.id = "fullscreenAIChat";
    root.className = "ai-chat-root";
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <header class="ai-chat-header">
        <button id="aiChatBack" class="ai-chat-icon-btn" type="button" aria-label="返回">‹</button>
        <button id="aiChatHistory" class="ai-chat-icon-btn" type="button" aria-label="会话记录">☰</button>
        <div class="ai-chat-heading">
          <strong id="aiChatTitle">新会话</strong>
          <span id="aiChatHeaderStatus">正在检查服务…</span>
        </div>
        <button id="aiChatNew" class="ai-chat-icon-btn" type="button" aria-label="新建会话">＋</button>
        <button id="aiChatSettings" class="ai-chat-icon-btn" type="button" aria-label="聊天设置">⚙</button>
      </header>
      <nav class="ai-chat-capability-bar" aria-label="回答能力模式">
        <button class="ai-chat-capability-toggle" id="aiChatThinkingToggle" type="button" aria-pressed="false">🧠 深度思考</button>
        <button class="ai-chat-capability-toggle" id="aiChatSearchToggle" type="button" aria-pressed="true">🌐 联网搜索</button>
      </nav>
      <main class="ai-chat-messages" id="aiChatMessages" aria-live="polite" aria-label="聊天记录"></main>
      <div class="ai-chat-scroll-control" id="aiChatScrollControl" hidden>
        <input id="aiChatScrollRange" type="range" min="0" max="1000" value="1000" aria-label="聊天记录滚动进度">
      </div>
      <div class="ai-chat-request-state" id="aiChatRequestState" role="status" hidden></div>
      <form class="ai-chat-composer" id="aiChatComposer">
        <textarea id="aiChatInput" rows="1" maxlength="60000" placeholder="输入消息…" aria-label="消息内容"></textarea>
        <button id="aiChatDismissKeyboard" class="ai-chat-dismiss-keyboard" type="button" aria-label="收起键盘">⌄</button>
        <button id="aiChatStop" class="ai-chat-stop" type="button" hidden>停止</button>
        <button id="aiChatSend" class="ai-chat-send" type="submit">发送</button>
      </form>
      <aside class="ai-chat-settings" id="aiChatSettingsPanel" aria-hidden="true">
        <div class="ai-chat-settings-backdrop" data-ai-chat-settings-close></div>
        <section>
          <header><div><strong>聊天设置</strong><span>文字聊天 · 系统语音</span></div><button type="button" data-ai-chat-settings-close>×</button></header>
          <div class="ai-chat-mode-card">
            <b>聊天模式</b>
            <div>
              <label><input type="radio" name="aiChatMode" value="local"><span><strong>基础离线应急</strong><small>无需密钥，但能力明显有限</small></span></label>
              <label><input type="radio" name="aiChatMode" value="online"><span><strong>在线模型聊天</strong><small>DeepSeek、OpenRouter 或 GitHub Models</small></span></label>
            </div>
            <p id="aiChatModeNote"></p>
          </div>
          <button class="ai-chat-api-entry" id="aiChatApiSettingsToggle" type="button">
            <span>🔑</span><b>模型接口设置</b><small id="aiChatApiEntryDetail">DeepSeek · 手机直连</small><i>›</i>
          </button>
          <div class="ai-chat-api-panel" id="aiChatApiPanel" hidden>
            <div class="ai-chat-direct-warning">
              <b>个人手机测试模式</b>
              <p>纯静态 WebCat 无法像服务器一样保护密钥。只建议使用你自己的设备和测试密钥；不要在共享设备使用，也不要截图或导出密钥。</p>
            </div>
            <label>
              <span>接入方式</span>
              <select id="aiChatTransportMode">
                <option value="direct">手机直连当前供应商</option>
                <option value="auto">自动选择（优先后端）</option>
                <option value="proxy">仅使用安全后端</option>
              </select>
            </label>
            <fieldset id="aiChatDirectFields">
              <label><span>模型供应商</span><select id="aiChatProvider"><option value="deepseek">DeepSeek</option><option value="openrouter">OpenRouter（含免费模型）</option><option value="github">GitHub Models（含 Microsoft Phi）</option></select></label>
              <label><span>接口地址</span><input id="aiChatDirectUrl" type="url" readonly value="https://api.deepseek.com/chat/completions"></label>
              <label><span>模型</span><select id="aiChatDirectModel"><option value="deepseek-v4-flash">deepseek-v4-flash（推荐测试）</option><option value="deepseek-v4-pro">deepseek-v4-pro</option></select></label>
              <label>
                <span id="aiChatApiKeyLabel">DeepSeek 接口密钥</span>
                <div class="ai-chat-key-row">
                  <input id="aiChatApiKey" type="password" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="粘贴接口密钥">
                  <button id="aiChatKeyVisibility" type="button" aria-label="显示或隐藏密钥">显示</button>
                </div>
                <small id="aiChatSavedKeyHint">尚未保存密钥</small>
              </label>
              <a class="ai-chat-free-key-link" id="aiChatFreeKeyLink" href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" hidden>前往供应商创建个人密钥</a>
              <small id="aiChatProviderNote">当前供应商：DeepSeek。用量和费用由 DeepSeek 账户承担。</small>
              <label class="ai-chat-persist-row"><input id="aiChatPersistKey" type="checkbox"><span>关闭应用后仍保存在本机</span></label>
            </fieldset>
            <div class="ai-chat-api-test-state" id="aiChatApiTestState" role="status"></div>
            <div class="ai-chat-api-actions">
              <button id="aiChatSaveAndTest" type="button">保存并测试</button>
              <button id="aiChatRemoveApiKey" type="button">删除密钥</button>
            </div>
          </div>
          <div class="ai-chat-service-card" id="aiChatServiceCard">
            <b id="aiChatServiceTitle">正在检查服务</b>
            <span id="aiChatServiceDetail">正在读取当前接口配置。</span>
            <button id="aiChatRefreshStatus" type="button">重新检查服务</button>
          </div>
          <button class="ai-chat-api-entry" id="aiChatVoiceSettingsToggle" type="button">
            <span>🔊</span><b>AI 回复朗读</b><small>温柔、冷静和自定义</small><i>›</i>
          </button>
          <div class="ai-chat-voice-panel" id="aiChatVoicePanel" hidden>
            <label><span>声音风格</span><select id="aiChatVoiceProfile"><option value="gentle">温柔版</option><option value="cool">冷静版</option><option value="custom">自定义</option></select></label>
            <label><span>系统发音人</span><select id="aiChatVoiceURI"><option value="">自动选择中文声音</option></select></label>
            <label class="ai-chat-range-field"><span>语速 <output id="aiChatVoiceRateValue">0.92</output></span><input id="aiChatVoiceRate" type="range" min="0.60" max="1.40" step="0.02" value="0.92"></label>
            <label class="ai-chat-range-field"><span>音调 <output id="aiChatVoicePitchValue">1.08</output></span><input id="aiChatVoicePitch" type="range" min="0.60" max="1.40" step="0.02" value="1.08"></label>
            <label class="ai-chat-range-field"><span>音量 <output id="aiChatVoiceVolumeValue">95%</output></span><input id="aiChatVoiceVolume" type="range" min="0" max="1" step="0.05" value="0.95"></label>
            <label class="ai-chat-persist-row"><input id="aiChatVoiceAutoRead" type="checkbox"><span>生成完成后自动朗读</span></label>
            <div class="ai-chat-voice-actions"><button id="aiChatVoicePreview" type="button">试听</button><button id="aiChatVoiceStop" type="button">停止</button></div>
            <div class="ai-chat-api-test-state" id="aiChatVoiceState" role="status"></div>
          </div>
          <button class="ai-chat-api-entry" id="aiChatKeyboardSettingsToggle" type="button">
            <span>⌨</span><b>键盘与滚动</b><small>手机输入遮挡补偿</small><i>›</i>
          </button>
          <div class="ai-chat-keyboard-panel" id="aiChatKeyboardPanel" hidden>
            <label class="ai-chat-persist-row"><input id="aiChatKeyboardFallback" type="checkbox"><span>键盘高度未上报时自动补偿</span></label>
            <label class="ai-chat-range-field"><span>补偿高度 <output id="aiChatKeyboardPercentValue">42%</output></span><input id="aiChatKeyboardPercent" type="range" min="30" max="60" step="1" value="42"></label>
            <p>图 2 这种输入框被键盘覆盖时保持开启；若输入栏抬得太高或太低，可拖动上面的进度条。</p>
          </div>
          <button class="ai-chat-api-entry" id="aiChatOutputSettingsToggle" type="button">
            <span>∞</span><b>输出与上下文</b><small>极致长回复 · 自动续写</small><i>›</i>
          </button>
          <div class="ai-chat-generation-panel" id="aiChatGenerationPanel" hidden>
            <label><span>单段输出上限</span><select id="aiChatMaxTokens"><option value="2048">标准 · 2048 Token</option><option value="4096">长回复 · 4096 Token</option><option value="8192">极致 · 8192 Token</option></select></label>
            <label><span>上下文容量</span><select id="aiChatContextChars"><option value="48000">稳定 · 约 4.8 万字符</option><option value="96000">增强 · 约 9.6 万字符</option><option value="160000">极致 · 约 16 万字符</option></select></label>
            <label class="ai-chat-persist-row"><input id="aiChatDeepThinking" type="checkbox"><span>深度思考：回答前检查前提、反例和边界</span></label>
            <label class="ai-chat-persist-row"><input id="aiChatAutoContinue" type="checkbox"><span>被模型截断时自动续写到完整结束</span></label>
            <label class="ai-chat-persist-row"><input id="aiChatWebSearch" type="checkbox"><span>联网搜索：维基公开知识与 GitHub 公开项目</span></label>
            <label><span>异常循环保护</span><select id="aiChatMaxSegments"><option value="4">最多连续 4 段</option><option value="8">最多连续 8 段</option><option value="16">最多连续 16 段</option><option value="32">最多连续 32 段</option></select></label>
            <p>真正的单次“无限输出”不受前端控制；这里会在模型返回“长度截断”时自动继续并拼接。每一段都会产生接口用量，可随时点击“停止”。</p>
          </div>
          <label class="ai-chat-session-field"><span>当前会话</span><select id="aiChatSessionSelect"></select></label>
          <div class="ai-chat-settings-actions">
            <button id="aiChatClearCurrent" type="button">清空当前会话</button>
            <button id="aiChatResetContext" type="button">重置当前上下文</button>
            <button id="aiChatDeleteCurrent" type="button">删除当前会话</button>
            <button id="aiChatClearAll" type="button">清空全部会话</button>
          </div>
          <p class="ai-chat-storage-note">会话和消息不再设置前端数量上限，可持续新建；最终容量取决于当前手机 WebView 的本地存储空间。存储较多时可删除旧会话或清空全部。</p>
          <div class="ai-chat-security-note">
            <b>密钥与数据</b>
            <p>安全后端模式不会把密钥交给前端。手机直连会把消息发送给你选择的供应商；密钥不会写入聊天记录、日记备份或数据导出。</p>
          </div>
        </section>
      </aside>
      <aside class="ai-chat-history-panel" id="aiChatHistoryPanel" aria-hidden="true">
        <div class="ai-chat-history-backdrop" data-ai-chat-history-close></div>
        <section>
          <header><div><strong>对话记录</strong><span>像 GPT 一样管理本机会话</span></div><button type="button" data-ai-chat-history-close>×</button></header>
          <button class="ai-chat-history-new" id="aiChatHistoryNew" type="button">＋ 新建聊天</button>
          <label class="ai-chat-history-search"><span>搜索会话</span><input id="aiChatHistorySearch" type="search" placeholder="输入标题或内容"></label>
          <div class="ai-chat-history-list" id="aiChatHistoryList"></div>
          <p>会话数量不设前端上限，最终取决于手机本地存储空间。</p>
        </section>
      </aside>`;
    document.body.appendChild(root);
    state.root = root;
    state.list = $("aiChatMessages");
    state.input = $("aiChatInput");
  }

  function bindUI() {
    $("aiChatBack").addEventListener("click", close);
    $("aiChatHistory").addEventListener("click", () => toggleHistory(true));
    $("aiChatNew").addEventListener("click", createNewSession);
    $("aiChatSettings").addEventListener("click", () => toggleSettings(true));
    document.querySelectorAll("[data-ai-chat-settings-close]").forEach(node => node.addEventListener("click", () => toggleSettings(false)));
    document.querySelectorAll("[data-ai-chat-history-close]").forEach(node => node.addEventListener("click", () => toggleHistory(false)));
    $("aiChatHistoryNew").addEventListener("click", createNewSession);
    $("aiChatHistorySearch").addEventListener("input", renderHistory);
    $("aiChatHistoryList").addEventListener("click", handleHistoryAction);
    document.querySelectorAll('input[name="aiChatMode"]').forEach(input => input.addEventListener("change", event => setChatMode(event.target.value)));
    $("aiChatApiSettingsToggle").addEventListener("click", toggleApiPanel);
    $("aiChatVoiceSettingsToggle").addEventListener("click", toggleVoicePanel);
    $("aiChatKeyboardSettingsToggle").addEventListener("click", toggleKeyboardPanel);
    $("aiChatOutputSettingsToggle").addEventListener("click", toggleOutputPanel);
    $("aiChatThinkingToggle").addEventListener("click", () => toggleCapability("deepThinking"));
    $("aiChatSearchToggle").addEventListener("click", () => toggleCapability("webSearch"));
    $("aiChatTransportMode").addEventListener("change", updateApiModeFields);
    $("aiChatProvider").addEventListener("change", () => renderProviderFields($("aiChatProvider").value, true));
    $("aiChatKeyVisibility").addEventListener("click", toggleKeyVisibility);
    $("aiChatSaveAndTest").addEventListener("click", saveAndTestApi);
    $("aiChatRemoveApiKey").addEventListener("click", removeApiKey);
    $("aiChatRefreshStatus").addEventListener("click", refreshServiceStatus);
    $("aiChatComposer").addEventListener("submit", event => { event.preventDefault(); send(); });
    $("aiChatDismissKeyboard").addEventListener("click", () => window.ShiguangKeyboardViewport?.dismiss?.());
    $("aiChatStop").addEventListener("click", stopGeneration);
    $("aiChatClearCurrent").addEventListener("click", clearCurrent);
    $("aiChatResetContext").addEventListener("click", resetCurrentContext);
    $("aiChatDeleteCurrent").addEventListener("click", deleteCurrentSession);
    $("aiChatClearAll").addEventListener("click", clearAll);
    $("aiChatSessionSelect").addEventListener("change", event => switchSession(event.target.value));
    $("aiChatScrollRange").addEventListener("input", event => {
      const maximum = Math.max(0, state.list.scrollHeight - state.list.clientHeight);
      state.list.scrollTop = maximum * Number(event.target.value) / 1000;
      state.stickToBottom = Number(event.target.value) > 970;
    });
    $("aiChatVoiceProfile").addEventListener("change", applyVoiceProfile);
    $("aiChatVoiceURI").addEventListener("change", () => saveVoiceSettings(false));
    ["aiChatVoiceRate", "aiChatVoicePitch", "aiChatVoiceVolume"].forEach(id => {
      $(id).addEventListener("input", () => saveVoiceSettings(true));
    });
    $("aiChatVoiceAutoRead").addEventListener("change", () => saveVoiceSettings(false));
    $("aiChatVoicePreview").addEventListener("click", previewVoice);
    $("aiChatVoiceStop").addEventListener("click", stopVoice);
    $("aiChatKeyboardFallback").addEventListener("change", saveKeyboardSettings);
    $("aiChatKeyboardPercent").addEventListener("input", saveKeyboardSettings);
    ["aiChatMaxTokens", "aiChatContextChars", "aiChatDeepThinking", "aiChatAutoContinue", "aiChatWebSearch", "aiChatMaxSegments"].forEach(id => {
      $(id).addEventListener("change", saveOutputSettings);
    });

    state.input.addEventListener("input", () => {
      resizeComposer();
      window.clearTimeout(state.draftTimer);
      state.draftTimer = window.setTimeout(() => store.setDraft(state.input.value), 120);
    });
    state.input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });
    state.list.addEventListener("scroll", () => {
      state.stickToBottom = state.list.scrollHeight - state.list.scrollTop - state.list.clientHeight < 88;
      updateScrollControl();
    }, { passive: true });
    state.list.addEventListener("click", handleMessageAction);

    window.addEventListener("shiguang:open-pet-chat", event => open(event.detail || {}));
    window.addEventListener("shiguang:keyboard-change", event => {
      if (!state.opened) return;
      if (event.detail.open && state.stickToBottom) scrollBottom(false);
      resizeComposer();
    });
    window.addEventListener("shiguang:voice-state", updateVoiceButtons);
    window.speechSynthesis?.addEventListener?.("voiceschanged", populateVoices);
  }

  function init() {
    if (state.initialized) return apiObject;
    state.initialized = true;
    createUI();
    state.chatMode = initialChatMode();
    state.outputSettings = loadOutputSettings();
    bindUI();
    render();
    renderModeSettings();
    refreshServiceStatus();
    return apiObject;
  }

  function open(options = {}) {
    init();
    if (!state.opened) {
      state.pageScrollY = window.scrollY || 0;
      document.body.style.top = `${-state.pageScrollY}px`;
    }
    state.opened = true;
    state.root.hidden = false;
    state.root.setAttribute("aria-hidden", "false");
    document.body.classList.add("ai-chat-open");
    window.PetManager?.setVisible?.(false);
    render(true);
    if (options.openSettings) toggleSettings(true);
    if (options.openApi && $("aiChatApiPanel").hidden) toggleApiPanel();
    if (options.currentDiary) showRequestState("当前为独立文本测试阶段，不会自动读取或发送日记内容。", "info", 3600);
    refreshServiceStatus();
    window.setTimeout(() => {
      if (options.openSettings) return;
      state.input.focus({ preventScroll: true });
      window.ShiguangKeyboardViewport?.keepVisible?.(state.input, false);
    }, 120);
  }

  function close() {
    if (!state.opened) return;
    store.setDraft(state.input.value);
    toggleSettings(false);
    toggleHistory(false);
    state.opened = false;
    state.root.hidden = true;
    state.root.setAttribute("aria-hidden", "true");
    document.body.classList.remove("ai-chat-open");
    document.body.style.top = "";
    window.scrollTo(0, state.pageScrollY);
    state.input.blur();
    window.PetManager?.setVisible?.(true);
  }

  function toggleSettings(opened) {
    const panel = $("aiChatSettingsPanel");
    panel.classList.toggle("is-open", opened);
    panel.setAttribute("aria-hidden", opened ? "false" : "true");
    if (opened) {
      state.input.blur();
      renderSessions();
      renderApiSettings();
      renderVoiceSettings();
      renderKeyboardSettings();
      renderOutputSettings();
    } else {
      $("aiChatApiPanel").hidden = true;
      $("aiChatApiSettingsToggle").classList.remove("is-open");
      $("aiChatVoicePanel").hidden = true;
      $("aiChatVoiceSettingsToggle").classList.remove("is-open");
      $("aiChatKeyboardPanel").hidden = true;
      $("aiChatKeyboardSettingsToggle").classList.remove("is-open");
      $("aiChatGenerationPanel").hidden = true;
      $("aiChatOutputSettingsToggle").classList.remove("is-open");
    }
  }

  function toggleHistory(opened) {
    const panel = $("aiChatHistoryPanel");
    if (!panel) return;
    panel.classList.toggle("is-open", opened);
    panel.setAttribute("aria-hidden", opened ? "false" : "true");
    if (opened) {
      state.input.blur();
      $("aiChatHistorySearch").value = "";
      renderHistory();
    }
  }

  function renderHistory() {
    const root = $("aiChatHistoryList");
    if (!root) return;
    const term = String($("aiChatHistorySearch")?.value || "").trim().toLowerCase();
    const activeId = store.active().id;
    const sessions = store.list().filter(session => !term || `${session.title} ${session.preview}`.toLowerCase().includes(term));
    root.innerHTML = sessions.length ? sessions.map(session => `
      <article class="${session.id === activeId ? "is-active" : ""}" data-history-session="${session.id}">
        <button type="button" data-history-open="${session.id}">
          <b>${escapeInline(session.title || "新会话")}</b>
          <span>${escapeInline(session.preview || "还没有消息")}</span>
          <small>${new Date(session.updatedAt).toLocaleDateString("zh-CN")} · ${session.messageCount} 条</small>
        </button>
        <button type="button" data-history-delete="${session.id}" aria-label="删除会话">×</button>
      </article>`).join("") : '<div class="ai-chat-history-empty">没有找到相应会话</div>';
  }

  function escapeInline(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[character]));
  }

  function safeSourceUrl(value) {
    try {
      const url = new URL(String(value || ""));
      const allowed = ["zh.wikipedia.org", "zh.wikinews.org", "github.com"];
      return url.protocol === "https:" && allowed.includes(url.hostname) ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  async function handleHistoryAction(event) {
    const openButton = event.target.closest("[data-history-open]");
    if (openButton) {
      switchSession(openButton.dataset.historyOpen);
      toggleHistory(false);
      return;
    }
    const deleteButton = event.target.closest("[data-history-delete]");
    if (!deleteButton) return;
    const session = store.list().find(item => item.id === deleteButton.dataset.historyDelete);
    if (!session) return;
    if (!await confirmAction(`删除会话“${session.title}”？`, "删除会话")) return;
    store.deleteSession?.(session.id);
    render(true);
    renderHistory();
  }

  function renderApiSettings() {
    const config = api.getConfig();
    $("aiChatTransportMode").value = config.mode;
    $("aiChatProvider").value = config.provider || "deepseek";
    renderProviderFields(config.provider || "deepseek", false);
    $("aiChatDirectModel").value = config.model;
    $("aiChatPersistKey").checked = config.persist;
    $("aiChatApiKey").value = "";
    $("aiChatApiKey").type = "password";
    $("aiChatKeyVisibility").textContent = "显示";
    $("aiChatApiKey").placeholder = config.hasKey ? "已保存；留空表示继续使用" : "粘贴 API Key";
    $("aiChatSavedKeyHint").textContent = config.hasKey
      ? `${config.providerLabel || PROVIDER_UI[config.provider]?.label || "当前供应商"} · 已保存：${config.maskedKey} · ${config.persist ? "仅本机长期保存" : "仅当前打开期间"}`
      : "尚未保存密钥";
    $("aiChatApiEntryDetail").textContent = `${config.providerLabel || PROVIDER_UI[config.provider]?.label || "在线模型"} · 手机直连`;
    updateApiModeFields();
  }

  function renderProviderFields(provider, resetModel = false) {
    const id = Object.hasOwn(PROVIDER_UI, provider) ? provider : "deepseek";
    const info = PROVIDER_UI[id];
    const model = $("aiChatDirectModel");
    const previous = model.value;
    model.replaceChildren(...info.models.map(([value, label]) => new Option(label, value)));
    const supported = info.models.some(([value]) => value === previous);
    model.value = !resetModel && supported ? previous : info.models[0][0];
    $("aiChatDirectUrl").value = info.url;
    $("aiChatApiKeyLabel").textContent = `${info.label} 接口密钥`;
    $("aiChatProviderNote").textContent = info.note;
    const keyLink = $("aiChatFreeKeyLink");
    keyLink.hidden = !info.keyUrl;
    if (info.keyUrl) {
      keyLink.href = info.keyUrl;
      keyLink.textContent = info.keyLink || `前往 ${info.label} 创建个人密钥`;
    }
    $("aiChatApiEntryDetail").textContent = `${info.label} · 手机直连`;
  }

  function toggleApiPanel() {
    const panel = $("aiChatApiPanel");
    panel.hidden = !panel.hidden;
    $("aiChatApiSettingsToggle").classList.toggle("is-open", !panel.hidden);
    if (!panel.hidden) renderApiSettings();
  }

  function toggleVoicePanel() {
    const panel = $("aiChatVoicePanel");
    panel.hidden = !panel.hidden;
    $("aiChatVoiceSettingsToggle").classList.toggle("is-open", !panel.hidden);
    if (!panel.hidden) renderVoiceSettings();
  }

  function toggleKeyboardPanel() {
    const panel = $("aiChatKeyboardPanel");
    panel.hidden = !panel.hidden;
    $("aiChatKeyboardSettingsToggle").classList.toggle("is-open", !panel.hidden);
    if (!panel.hidden) renderKeyboardSettings();
  }

  function toggleOutputPanel() {
    const panel = $("aiChatGenerationPanel");
    panel.hidden = !panel.hidden;
    $("aiChatOutputSettingsToggle").classList.toggle("is-open", !panel.hidden);
    if (!panel.hidden) renderOutputSettings();
  }

  function populateVoices() {
    const select = $("aiChatVoiceURI");
    if (!select || !voice) return;
    const current = voice.getSettings().voiceURI || "";
    const voices = voice.getVoices();
    const chinese = voices.filter(item => /^zh/i.test(item.lang));
    const visible = chinese.length ? chinese : voices;
    const options = [new Option("自动选择中文声音", "")];
    visible.forEach(item => {
      const label = `${item.name} · ${item.lang}${item.localService ? " · 本机" : ""}`;
      options.push(new Option(label, item.voiceURI));
    });
    select.replaceChildren(...options);
    select.value = visible.some(item => item.voiceURI === current) ? current : "";
  }

  function renderVoiceSettings() {
    if (!voice) return;
    const settings = voice.getSettings();
    $("aiChatVoiceProfile").value = settings.profile || "gentle";
    $("aiChatVoiceRate").value = String(settings.rate);
    $("aiChatVoicePitch").value = String(settings.pitch);
    $("aiChatVoiceVolume").value = String(settings.volume);
    $("aiChatVoiceAutoRead").checked = Boolean(settings.autoRead);
    updateVoiceRangeLabels();
    populateVoices();
    $("aiChatVoiceState").textContent = voice.canSpeak()
      ? "使用手机系统语音，不需要额外 MP3。"
      : "当前内置浏览器没有可用的系统语音。";
    $("aiChatVoiceState").dataset.tone = voice.canSpeak() ? "" : "error";
  }

  function updateVoiceRangeLabels() {
    $("aiChatVoiceRateValue").textContent = Number($("aiChatVoiceRate").value).toFixed(2);
    $("aiChatVoicePitchValue").textContent = Number($("aiChatVoicePitch").value).toFixed(2);
    $("aiChatVoiceVolumeValue").textContent = `${Math.round(Number($("aiChatVoiceVolume").value) * 100)}%`;
  }

  function applyVoiceProfile() {
    const profile = $("aiChatVoiceProfile").value;
    const preset = VOICE_PRESETS[profile];
    if (preset) {
      $("aiChatVoiceRate").value = String(preset.rate);
      $("aiChatVoicePitch").value = String(preset.pitch);
      $("aiChatVoiceVolume").value = String(preset.volume);
    }
    saveVoiceSettings(false);
  }

  function saveVoiceSettings(markCustom = false) {
    if (!voice) return;
    if (markCustom) $("aiChatVoiceProfile").value = "custom";
    updateVoiceRangeLabels();
    voice.save({
      profile: $("aiChatVoiceProfile").value,
      voiceURI: $("aiChatVoiceURI").value,
      rate: Number($("aiChatVoiceRate").value),
      pitch: Number($("aiChatVoicePitch").value),
      volume: Number($("aiChatVoiceVolume").value),
      autoRead: $("aiChatVoiceAutoRead").checked
    });
  }

  function previewVoice() {
    saveVoiceSettings(false);
    if (!voice?.canSpeak()) {
      $("aiChatVoiceState").dataset.tone = "error";
      $("aiChatVoiceState").textContent = "当前内置浏览器没有可用的系统语音。";
      return;
    }
    voice.speak("这是当前声音的试听效果。你可以继续调节语速、音调和音量。", {
      onStart() {
        $("aiChatVoiceState").dataset.tone = "success";
        $("aiChatVoiceState").textContent = "正在试听…";
      },
      onEnd() {
        $("aiChatVoiceState").textContent = "试听完成";
      },
      onError(error) {
        $("aiChatVoiceState").dataset.tone = "error";
        $("aiChatVoiceState").textContent = error.message || "试听失败";
      }
    });
  }

  function stopVoice() {
    voice?.stopSpeaking?.();
    state.speakingId = "";
    updateVoiceButtons();
    if ($("aiChatVoiceState")) $("aiChatVoiceState").textContent = "已停止朗读";
  }

  function renderKeyboardSettings() {
    const manager = window.ShiguangKeyboardViewport;
    const settings = manager?.getSettings?.() || { enabled: true, percent: 42 };
    $("aiChatKeyboardFallback").checked = settings.enabled;
    $("aiChatKeyboardPercent").value = String(settings.percent);
    $("aiChatKeyboardPercentValue").textContent = `${settings.percent}%`;
  }

  function saveKeyboardSettings() {
    const settings = window.ShiguangKeyboardViewport?.saveSettings?.({
      enabled: $("aiChatKeyboardFallback").checked,
      percent: Number($("aiChatKeyboardPercent").value)
    });
    $("aiChatKeyboardPercentValue").textContent = `${settings?.percent || $("aiChatKeyboardPercent").value}%`;
  }

  function loadOutputSettings() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(OUTPUT_SETTINGS_KEY) || "{}") || {}; } catch (_) {}
    const maxTokens = [2048, 4096, 8192].includes(Number(raw.maxTokens)) ? Number(raw.maxTokens) : DEFAULT_OUTPUT_SETTINGS.maxTokens;
    const contextChars = [48000, 96000, 160000].includes(Number(raw.contextChars)) ? Number(raw.contextChars) : DEFAULT_OUTPUT_SETTINGS.contextChars;
    const maxSegments = [4, 8, 16, 32].includes(Number(raw.maxSegments)) ? Number(raw.maxSegments) : DEFAULT_OUTPUT_SETTINGS.maxSegments;
    return {
      maxTokens,
      contextChars,
      maxSegments,
      autoContinue: raw.autoContinue === undefined ? DEFAULT_OUTPUT_SETTINGS.autoContinue : Boolean(raw.autoContinue),
      webSearch: raw.webSearch === undefined ? DEFAULT_OUTPUT_SETTINGS.webSearch : Boolean(raw.webSearch),
      deepThinking: raw.deepThinking === undefined ? DEFAULT_OUTPUT_SETTINGS.deepThinking : Boolean(raw.deepThinking)
    };
  }

  function renderOutputSettings() {
    $("aiChatMaxTokens").value = String(state.outputSettings.maxTokens);
    $("aiChatContextChars").value = String(state.outputSettings.contextChars);
    $("aiChatDeepThinking").checked = Boolean(state.outputSettings.deepThinking);
    $("aiChatAutoContinue").checked = Boolean(state.outputSettings.autoContinue);
    $("aiChatWebSearch").checked = Boolean(state.outputSettings.webSearch);
    $("aiChatMaxSegments").value = String(state.outputSettings.maxSegments);
    updateCapabilityToggles();
  }

  function saveOutputSettings() {
    state.outputSettings = {
      maxTokens: Number($("aiChatMaxTokens").value),
      contextChars: Number($("aiChatContextChars").value),
      deepThinking: $("aiChatDeepThinking").checked,
      autoContinue: $("aiChatAutoContinue").checked,
      webSearch: $("aiChatWebSearch").checked,
      maxSegments: Number($("aiChatMaxSegments").value)
    };
    localStorage.setItem(OUTPUT_SETTINGS_KEY, JSON.stringify(state.outputSettings));
    updateCapabilityToggles();
    showRequestState("输出与上下文设置已保存", "success", 1400);
  }

  function updateCapabilityToggles() {
    const online = state.chatMode === "online";
    const thinking = $("aiChatThinkingToggle");
    const search = $("aiChatSearchToggle");
    if (thinking) {
      thinking.setAttribute("aria-pressed", String(Boolean(state.outputSettings.deepThinking)));
      thinking.disabled = !online;
      thinking.textContent = state.outputSettings.deepThinking ? "🧠 深度思考 · 开" : "🧠 深度思考";
    }
    if (search) {
      search.setAttribute("aria-pressed", String(Boolean(state.outputSettings.webSearch)));
      search.disabled = !online;
      search.textContent = state.outputSettings.webSearch ? "🌐 联网搜索 · 开" : "🌐 联网搜索";
    }
  }

  function toggleCapability(name) {
    if (state.chatMode !== "online" || !["deepThinking", "webSearch"].includes(name)) return;
    state.outputSettings = { ...state.outputSettings, [name]: !state.outputSettings[name] };
    localStorage.setItem(OUTPUT_SETTINGS_KEY, JSON.stringify(state.outputSettings));
    renderOutputSettings();
    showRequestState(
      `${name === "deepThinking" ? "深度思考" : "联网搜索"}已${state.outputSettings[name] ? "开启" : "关闭"}`,
      "success",
      1200
    );
  }

  function updateApiModeFields() {
    const proxyOnly = $("aiChatTransportMode").value === "proxy";
    $("aiChatDirectFields").disabled = proxyOnly;
    $("aiChatSaveAndTest").textContent = proxyOnly ? "检查后端连接" : "保存并测试";
  }

  function toggleKeyVisibility() {
    const field = $("aiChatApiKey");
    const visible = field.type === "text";
    field.type = visible ? "password" : "text";
    $("aiChatKeyVisibility").textContent = visible ? "显示" : "隐藏";
  }

  async function saveAndTestApi() {
    const button = $("aiChatSaveAndTest");
    const output = $("aiChatApiTestState");
    button.disabled = true;
    output.dataset.tone = "loading";
    output.textContent = "正在保存并测试接口…";
    try {
      api.saveConfig({
        mode: $("aiChatTransportMode").value,
        provider: $("aiChatProvider").value,
        model: $("aiChatDirectModel").value,
        apiKey: $("aiChatApiKey").value,
        persist: $("aiChatPersistKey").checked
      });
      $("aiChatApiKey").value = "";
      const result = await api.testConnection();
      await refreshServiceStatus();
      renderApiSettings();
      $("aiChatApiTestState").dataset.tone = "success";
      $("aiChatApiTestState").textContent = `测试成功：${result.message || "接口连接正常"} · ${result.model || ""}`;
    } catch (error) {
      output.dataset.tone = "error";
      output.textContent = error.message || "接口测试失败";
      await refreshServiceStatus();
    } finally {
      button.disabled = false;
    }
  }

  async function removeApiKey() {
    const providerLabel = api.getConfig().providerLabel || "当前供应商";
    const confirmed = window.AppDialog?.confirm
      ? await window.AppDialog.confirm(`删除手机直连模式中保存的 ${providerLabel} API Key？`, { title: "API 接口设置", confirmText: "删除密钥" })
      : window.confirm(`删除已保存的 ${providerLabel} API Key？`);
    if (!confirmed) return;
    api.clearConfig();
    renderApiSettings();
    $("aiChatApiTestState").dataset.tone = "success";
    $("aiChatApiTestState").textContent = "已从当前会话和本机存储中删除密钥";
    await refreshServiceStatus();
  }

  function setHeaderStatus(text, tone = "") {
    const node = $("aiChatHeaderStatus");
    node.textContent = text;
    node.dataset.tone = tone;
  }

  function initialChatMode() {
    const saved = localStorage.getItem(CHAT_MODE_KEY);
    if (["local", "online"].includes(saved)) return saved;
    return api.getConfig?.().hasKey ? "online" : "local";
  }

  function renderModeSettings() {
    document.querySelectorAll('input[name="aiChatMode"]').forEach(input => {
      input.checked = input.value === state.chatMode;
    });
    const note = $("aiChatModeNote");
    if (note) {
      note.textContent = state.chatMode === "local"
        ? "基础离线应急不会请求云端，但它不是完整模型，只适合日期、简单计算、应用帮助和有限的上下文回应。"
        : "在线模式会调用 DeepSeek、OpenRouter 或 GitHub Models；可在聊天顶部随时开关深度思考与联网搜索。";
    }
    $("aiChatApiSettingsToggle")?.classList.toggle("is-secondary", state.chatMode === "local");
    updateCapabilityToggles();
  }

  async function setChatMode(mode, options = {}) {
    const nextMode = mode === "online" ? "online" : "local";
    const changed = Boolean(state.chatMode && state.chatMode !== nextMode);
    state.chatMode = nextMode;
    localStorage.setItem(CHAT_MODE_KEY, state.chatMode);
    if (changed && state.input) {
      store.setDraft(state.input.value || "");
      store.newSession();
      state.input.value = "";
      state.stickToBottom = true;
      render(true);
    }
    renderModeSettings();
    if (state.chatMode === "local") $("aiChatApiPanel").hidden = true;
    if (!options.silent) {
      showRequestState(state.chatMode === "local" ? "已切换到基础离线应急" : "已切换到在线模型聊天", "success", 1500);
    }
    await refreshServiceStatus();
    renderMessages(false);
  }

  async function refreshServiceStatus() {
    setHeaderStatus("正在检查服务…", "loading");
    $("aiChatServiceTitle").textContent = "正在检查服务";
    if (state.chatMode === "local") {
      const result = await localChat.status();
      state.service = result;
      setHeaderStatus(`基础离线应急 · ${result.model}`, "ready");
      $("aiChatServiceTitle").textContent = result.model;
      $("aiChatServiceDetail").textContent = result.limited
        ? "当前使用基础离线应急：不会上传消息，但能力有限。需要完整问答时请使用 GitHub Models、OpenRouter 或 DeepSeek。"
        : "当前设备提供可用的本地模型：无需接口密钥，消息留在设备中。";
      $("aiChatServiceCard").dataset.state = "ready";
      $("aiChatRefreshStatus").textContent = "重新检查设备能力";
      renderModeSettings();
      return true;
    }
    const result = await api.status();
    state.service = result;
    const configured = Boolean(result.ok && result.configured);
    const model = result.model || "deepseek-v4-flash";
    if (configured) {
      const providerLabel = result.providerLabel
        || (result.provider === "openrouter" ? "OpenRouter" : (result.provider === "github" ? "GitHub Models" : "DeepSeek"));
      setHeaderStatus(`${providerLabel} 已连接 · ${model}`, "ready");
      $("aiChatServiceTitle").textContent = result.transport === "direct" ? "手机直连已配置" : "安全后端已就绪";
      $("aiChatServiceDetail").textContent = result.transport === "direct"
        ? `供应商：${providerLabel} · 模型：${model}。密钥${result.persistent ? "保存在本机" : "只保留到本次应用关闭"}。`
        : `模型：${model}。密钥只存在后端环境变量中。`;
      $("aiChatServiceCard").dataset.state = "ready";
    } else {
      setHeaderStatus("聊天服务未连接", "error");
      $("aiChatServiceTitle").textContent = "尚未配置聊天接口";
      $("aiChatServiceDetail").textContent = result.error || "请打开上方 API 接口设置。";
      $("aiChatServiceCard").dataset.state = "error";
    }
    $("aiChatRefreshStatus").textContent = "重新检查服务";
    renderModeSettings();
    return configured;
  }

  function render(forceBottom = false) {
    const session = store.active();
    $("aiChatTitle").textContent = session.title || "新会话";
    state.input.value = session.draft || "";
    resizeComposer();
    renderMessages(forceBottom);
    renderSessions();
  }

  function renderSessions() {
    const select = $("aiChatSessionSelect");
    if (!select) return;
    const activeId = store.active().id;
    select.replaceChildren(...store.list().map(session => {
      const option = document.createElement("option");
      option.value = session.id;
      option.textContent = `${session.title} · ${session.messageCount} 条`;
      option.selected = session.id === activeId;
      return option;
    }));
  }

  function renderMessages(forceBottom = false) {
    const wasAtBottom = state.stickToBottom;
    const session = store.active();
    state.list.replaceChildren();
    if (!session.messages.length) {
      const empty = document.createElement("div");
      empty.className = "ai-chat-empty";
      empty.innerHTML = `<img src="assets/reader-companion.webp" alt=""><strong>开始一次文本对话</strong><p>消息会按 API 设置发送给当前在线模型供应商。当前阶段不会读取日记、记忆或其他页面数据。</p>`;
      if (state.chatMode === "local") {
        empty.querySelector("p").textContent = "基础离线应急模式只提供简单问答；如需更准确、连续的回答，请切换在线模型。消息不会发送给云端。";
      }
      state.list.appendChild(empty);
    } else {
      session.messages.forEach(message => state.list.appendChild(messageNode(message)));
    }
    if (forceBottom || wasAtBottom) scrollBottom(false);
    requestAnimationFrame(updateScrollControl);
  }

  function messageNode(message) {
    const article = document.createElement("article");
    article.className = `ai-chat-message is-${message.role} is-${message.status}`;
    article.dataset.messageId = message.id;
    const bubble = document.createElement("div");
    bubble.className = "ai-chat-bubble";
    const content = document.createElement("div");
    content.className = "ai-chat-content";
    if (message.role === "assistant" && message.content && markdown) markdown.renderInto(content, message.content);
    else content.textContent = message.content || (message.status === "streaming" ? "正在生成…" : "");
    bubble.appendChild(content);

    if (message.role === "assistant" && Array.isArray(message.sources) && message.sources.length) {
      const safeSources = message.sources
        .map(item => ({ ...item, url: safeSourceUrl(item.url) }))
        .filter(item => item.url);
      const sources = document.createElement("details");
      sources.className = "ai-chat-sources";
      sources.innerHTML = `<summary>已检索 ${safeSources.length} 个公开来源</summary><div>${safeSources.map((item, index) => `
        <a href="${escapeInline(item.url)}" target="_blank" rel="noopener noreferrer"><b>${index + 1}. ${escapeInline(item.title)}</b><span>${escapeInline(item.provider || "公开来源")}</span></a>`).join("")}</div>`;
      if (safeSources.length) bubble.appendChild(sources);
    }

    if (message.status === "failed") {
      const error = document.createElement("div");
      error.className = "ai-chat-error";
      error.textContent = message.error || "生成失败";
      bubble.appendChild(error);
    }

    if (message.role === "assistant") {
      const actions = document.createElement("div");
      actions.className = "ai-chat-message-actions";
      if (message.content) actions.append(actionButton("copy", "复制"));
      if (message.content) actions.append(actionButton("speak", state.speakingId === message.id ? "停止朗读" : "朗读"));
      if (message.status === "failed") actions.append(actionButton("retry", "重试"));
      else if (message.status !== "streaming") actions.append(actionButton("regenerate", "重新回答"));
      bubble.appendChild(actions);
    }
    article.appendChild(bubble);
    return article;
  }

  function actionButton(action, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.messageAction = action;
    button.textContent = label;
    return button;
  }

  function scheduleRender() {
    if (state.renderFrame) return;
    state.renderFrame = requestAnimationFrame(() => {
      state.renderFrame = 0;
      const node = state.list.querySelector(`[data-message-id="${CSS.escape(state.streamingId)}"] .ai-chat-content`);
      if (node) {
        const next = state.streamingText || "";
        const now = performance.now();
        const richText = /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|```|>)|\\[\[(]|\*\*|__|\$[^$\n]+\$/m.test(next);
        if (richText && markdown && (now - state.lastMarkdownRenderAt > 140 || !state.renderedText)) {
          markdown.renderInto(node, next);
          state.lastMarkdownRenderAt = now;
        } else if (!richText && state.renderedText && next.startsWith(state.renderedText) && node.textContent === state.renderedText) {
          node.append(document.createTextNode(next.slice(state.renderedText.length)));
        } else {
          if (!richText) node.textContent = next || "正在生成…";
        }
        state.renderedText = next;
      }
      if (state.stickToBottom) state.list.scrollTop = state.list.scrollHeight;
      const now = performance.now();
      if (now - state.lastScrollControlAt > 80) {
        state.lastScrollControlAt = now;
        updateScrollControl();
      }
    });
  }

  function apiMessages(excludeId = "") {
    const messages = (store.contextMessages?.() || store.active().messages)
      .filter(message => message.id !== excludeId && message.status !== "failed" && message.content.trim())
      .map(message => ({ role: message.role, content: message.content }));
    return fitContextMessages(messages, state.outputSettings.contextChars);
  }

  function fitContextMessages(messages, budget = 160000) {
    const selected = [];
    let used = 0;
    for (let index = messages.length - 1; index >= 0 && selected.length < 256; index -= 1) {
      const item = messages[index];
      const remaining = Math.max(0, budget - used);
      if (!remaining) break;
      const raw = String(item.content || "");
      const content = raw.length > remaining ? raw.slice(-remaining) : raw;
      if (!content.trim()) continue;
      selected.unshift({ role: item.role, content });
      used += content.length;
    }
    return selected;
  }

  function continuationMessages(baseMessages, fullReply) {
    const replyBudget = Math.min(80000, Math.max(24000, Math.round(state.outputSettings.contextChars * .55)));
    return fitContextMessages([
      ...baseMessages,
      { role: "assistant", content: fullReply.slice(-replyBudget) },
      {
        role: "user",
        content: "刚才的回复因为达到单段长度上限而被截断。请从截断处直接继续，不要重复前文，不要重新写标题；完成剩余内容后正常结束。"
      }
    ], state.outputSettings.contextChars);
  }

  function addKnowledgeContext(messages, context) {
    if (!context) return messages;
    const next = messages.map(item => ({ ...item }));
    for (let index = next.length - 1; index >= 0; index -= 1) {
      if (next[index].role !== "user") continue;
      next[index].content = [
        "【应用实时检索到的公开参考材料】",
        context,
        "【用户原始问题】",
        next[index].content
      ].join("\n\n");
      break;
    }
    return fitContextMessages(next, state.outputSettings.contextChars);
  }

  async function send(rawText = "", options = {}) {
    if (state.generating) return;
    const text = String(rawText || state.input.value || "").trim().slice(0, 60000);
    if (!text) return;
    const now = performance.now();
    if (!options.reuseUser && state.lastSubmit.text === text && now - state.lastSubmit.at < 1500) {
      showRequestState("这条消息刚刚已经发送。", "info", 1800);
      return;
    }
    state.lastSubmit = { text, at: now };
    if (!await refreshServiceStatus()) {
      showRequestState("聊天服务尚未就绪。请打开右上角设置检查聊天模式。", "error");
      return;
    }

    if (!options.reuseUser) store.appendMessage("user", text);
    store.setDraft("");
    state.input.value = "";
    resizeComposer();
    const assistant = store.appendMessage("assistant", "", { status: "streaming" });
    state.streamingId = assistant.id;
    state.streamingText = "";
    state.renderedText = "";
    state.lastMarkdownRenderAt = 0;
    state.generating = true;
    state.controller = new AbortController();
    setGenerating(true);
    renderMessages(true);

    try {
      const client = state.chatMode === "local" ? localChat : api;
      let sources = [];
      let baseMessages = apiMessages(assistant.id);
      if (state.chatMode === "online" && state.outputSettings.webSearch && knowledgeSearch?.search) {
        showRequestState("正在检索公开知识与 GitHub 公开项目…", "info");
        const searchResult = await knowledgeSearch.search(text, { signal: state.controller.signal });
        sources = searchResult.sources || [];
        if (searchResult.context) {
          baseMessages = addKnowledgeContext(baseMessages, searchResult.context);
          showRequestState(`已找到 ${sources.length} 个公开来源，正在综合回答…`, "info");
        } else if (searchResult.searched) {
          showRequestState(searchResult.error || "没有找到适合的公开参考，将使用模型自身推理回答。", "info", 2200);
        }
      }
      let requestMessages = baseMessages;
      let completeText = "";
      let segment = 0;
      let transport = "";
      let reachedProtection = false;
      while (true) {
        const prefix = completeText;
        const result = await client.stream(requestMessages, {
          signal: state.controller.signal,
          maxTokens: state.outputSettings.maxTokens,
          deepThinking: state.outputSettings.deepThinking,
          timeoutMs: 240000,
          transport,
          onDelta(_delta, full) {
            state.streamingText = prefix + full;
            assistant.content = state.streamingText;
            scheduleRender();
          }
        });
        transport = result.transport || transport;
        completeText = prefix + result.text;
        state.streamingText = completeText;
        assistant.content = completeText;
        segment += 1;
        const shouldContinue = state.chatMode === "online"
          && state.outputSettings.autoContinue
          && result.finishReason === "length";
        if (!shouldContinue) break;
        if (segment >= state.outputSettings.maxSegments) {
          reachedProtection = true;
          break;
        }
        showRequestState(`第 ${segment} 段已到模型上限，正在自动续写…`, "info");
        requestMessages = continuationMessages(baseMessages, completeText);
      }
      store.updateMessage(assistant.id, {
        content: completeText,
        status: reachedProtection ? "stopped" : "done",
        error: "",
        sources
      });
      state.streamingText = completeText;
      showRequestState(
        reachedProtection ? `已达到连续 ${state.outputSettings.maxSegments} 段保护，可发送“继续”接着生成。` : (segment > 1 ? `回复完成 · 已自动拼接 ${segment} 段` : "回复完成"),
        reachedProtection ? "info" : "success",
        reachedProtection ? 4200 : 1600
      );
      window.PetStreak?.record?.("ai");
      if (voice?.getSettings?.().autoRead) speakMessage({ ...assistant, content: completeText });
    } catch (error) {
      if (error?.name === "AbortError") {
        const partial = state.streamingText || error.partialText;
        if (partial) store.updateMessage(assistant.id, { content: partial, status: "stopped", error: "" });
        else store.removeMessage(assistant.id);
        showRequestState("已停止生成", "info", 1600);
      } else {
        store.updateMessage(assistant.id, { content: state.streamingText, status: "failed", error: error.message || "生成失败" });
        showRequestState("生成失败，可点击消息下方“重试”。", "error");
      }
    } finally {
      state.generating = false;
      state.controller = null;
      state.streamingId = "";
      state.renderedText = "";
      setGenerating(false);
      renderMessages(true);
      renderSessions();
      $("aiChatTitle").textContent = store.active().title;
    }
  }

  function setGenerating(active) {
    $("aiChatStop").hidden = !active;
    $("aiChatSend").hidden = active;
    $("aiChatNew").disabled = active;
    $("aiChatInput").disabled = active;
    const readyText = state.chatMode === "local"
      ? `免密本地聊天 · ${state.service.model || "内置离线助手"}`
      : `${state.service.providerLabel || (state.service.provider === "openrouter" ? "OpenRouter" : "DeepSeek")} 已连接 · ${state.service.model || "deepseek-v4-flash"}`;
    setHeaderStatus(active ? "正在生成，可随时停止" : (state.service.configured ? readyText : "聊天服务未连接"), active ? "loading" : (state.service.configured ? "ready" : "error"));
  }

  function stopGeneration() {
    if (!state.generating) return;
    state.controller?.abort(new DOMException("用户停止生成", "AbortError"));
  }

  async function handleMessageAction(event) {
    const button = event.target.closest("[data-message-action]");
    if (!button || state.generating) return;
    const article = button.closest("[data-message-id]");
    const id = article?.dataset.messageId;
    const session = store.active();
    const index = session.messages.findIndex(message => message.id === id);
    if (index < 0) return;
    const message = session.messages[index];
    if (button.dataset.messageAction === "copy") {
      await copyText(message.content);
      showRequestState("已复制回复", "success", 1200);
      return;
    }
    if (button.dataset.messageAction === "speak") {
      speakMessage(message);
      return;
    }
    let userIndex = index - 1;
    while (userIndex >= 0 && session.messages[userIndex].role !== "user") userIndex -= 1;
    if (userIndex < 0) return;
    const user = session.messages[userIndex];
    store.removeAfter(user.id);
    renderMessages(true);
    send(user.content, { reuseUser: true });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (_) {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  function speakMessage(message) {
    if (!voice?.canSpeak?.()) {
      showRequestState("当前内置浏览器没有可用的系统语音。", "error", 2600);
      return;
    }
    if (voice.isSpeaking() && state.speakingId === message.id) {
      stopVoice();
      return;
    }
    voice.stopSpeaking();
    state.speakingId = message.id;
    updateVoiceButtons();
    voice.speak(message.content, {
      onStart: updateVoiceButtons,
      onEnd() {
        state.speakingId = "";
        updateVoiceButtons();
      },
      onError(error) {
        state.speakingId = "";
        updateVoiceButtons();
        showRequestState(error.message || "朗读失败", "error", 2600);
      }
    });
  }

  function updateVoiceButtons() {
    if (!state.list) return;
    state.list.querySelectorAll("[data-message-action='speak']").forEach(button => {
      const messageId = button.closest("[data-message-id]")?.dataset.messageId || "";
      button.textContent = voice?.isSpeaking?.() && state.speakingId === messageId ? "停止朗读" : "朗读";
    });
  }

  function resizeComposer() {
    if (!state.input) return;
    state.input.style.height = "auto";
    const maximum = Math.min(168, Math.max(104, Math.round((window.visualViewport?.height || window.innerHeight) * .32)));
    state.input.style.height = `${Math.max(44, Math.min(maximum, state.input.scrollHeight))}px`;
    window.ShiguangKeyboardViewport?.keepVisible?.(state.input, false);
  }

  function scrollBottom(smooth = false) {
    requestAnimationFrame(() => {
      state.list.scrollTo({ top: state.list.scrollHeight, behavior: smooth ? "smooth" : "auto" });
      state.stickToBottom = true;
      updateScrollControl();
    });
  }

  function updateScrollControl() {
    const control = $("aiChatScrollControl");
    const range = $("aiChatScrollRange");
    if (!control || !range || !state.list) return;
    const maximum = Math.max(0, state.list.scrollHeight - state.list.clientHeight);
    control.hidden = maximum < 24;
    if (!maximum || range.matches(":active")) return;
    range.value = String(Math.round(state.list.scrollTop / maximum * 1000));
  }

  function switchSession(id) {
    stopGeneration();
    store.setDraft(state.input.value);
    store.switchSession(id);
    state.stickToBottom = true;
    render(true);
    toggleSettings(false);
    toggleHistory(false);
  }

  function createNewSession() {
    stopGeneration();
    store.setDraft(state.input.value);
    store.newSession();
    state.stickToBottom = true;
    render(true);
    toggleSettings(false);
    toggleHistory(false);
    state.input.focus();
  }

  async function confirmAction(message, confirmText) {
    if (window.AppDialog?.confirm) return window.AppDialog.confirm(message, { title: "聊天记录", confirmText });
    return window.confirm(message);
  }

  async function clearCurrent() {
    if (!await confirmAction("清空当前会话？其他会话不会被删除。", "清空当前")) return;
    stopGeneration();
    store.clearCurrent();
    render(true);
    toggleSettings(false);
  }

  async function resetCurrentContext() {
    if (!await confirmAction("重置当前会话的模型上下文？屏幕上的聊天记录会保留，但下一条消息不会再把旧内容发送给模型。", "重置上下文")) return;
    stopGeneration();
    store.resetContext?.();
    toggleSettings(false);
    showRequestState("上下文已重置；可见聊天记录仍保留", "success", 2600);
  }

  async function deleteCurrentSession() {
    if (!await confirmAction("删除当前会话及其本机聊天记录？其他会话不会受影响。", "删除会话")) return;
    stopGeneration();
    store.deleteCurrent?.();
    state.stickToBottom = true;
    render(true);
    toggleSettings(false);
  }

  async function clearAll() {
    if (!await confirmAction("清空全部聊天会话？日记和其他本地数据不会受影响。", "清空全部")) return;
    stopGeneration();
    store.clearAll();
    render(true);
    toggleSettings(false);
  }

  function showRequestState(text, tone = "info", duration = 0) {
    const node = $("aiChatRequestState");
    node.textContent = text;
    node.dataset.tone = tone;
    node.hidden = false;
    window.clearTimeout(showRequestState.timer);
    if (duration) showRequestState.timer = window.setTimeout(() => { node.hidden = true; }, duration);
  }

  const apiObject = {
    init,
    open,
    close,
    openManager() { open({ openSettings: true }); },
    openApiSettings() { void setChatMode("online", { silent: true }); open({ openSettings: true, openApi: true }); },
    openLocal() { void setChatMode("local", { silent: true }); open(); },
    isOpen: () => state.opened,
    newSession: createNewSession,
    stopGeneration,
    clearChats: clearAll,
    clearContext: resetCurrentContext,
    useCurrentDiary() { open({ currentDiary: true }); },
    getConversationCount: () => store.list().reduce((sum, session) => sum + session.messageCount, 0),
    getSettings: () => ({ mode: state.chatMode, model: state.service.model || "内置离线助手", output: { ...state.outputSettings } }),
    setSetting() {}
  };

  window.FullscreenAIChat = apiObject;
  window.PetChat = apiObject;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
