(function () {
  "use strict";
  if (window.DeepSeekProxyClient) return;

  const PROXY_BASE = String(window.AI_CHAT_API_BASE || (location.protocol === "file:" ? "http://127.0.0.1:8787" : "")).replace(/\/+$/, "");
  const SESSION_KEY = "shiguang-deepseek-direct-session-v1";
  const PERSIST_KEY = "shiguang-deepseek-direct-config-v1";
  const MAX_OUTPUT_TOKENS = 8192;
  const PROVIDERS = Object.freeze({
    deepseek: {
      label: "DeepSeek",
      apiUrl: "https://api.deepseek.com/chat/completions",
      defaultModel: "deepseek-v4-flash",
      models: new Set(["deepseek-v4-flash", "deepseek-v4-pro"]),
      maxOutputTokens: 8192
    },
    openrouter: {
      label: "OpenRouter",
      apiUrl: "https://openrouter.ai/api/v1/chat/completions",
      defaultModel: "openrouter/free",
      models: new Set(["openrouter/free"]),
      maxOutputTokens: 8192
    },
    github: {
      label: "GitHub Models",
      apiUrl: "https://models.github.ai/inference/chat/completions",
      defaultModel: "microsoft/Phi-4-mini-instruct",
      models: new Set(["microsoft/Phi-4-mini-instruct", "microsoft/Phi-4"]),
      maxOutputTokens: 4000
    }
  });
  const SYSTEM_PROMPT = [
    "你是“拾光日记文字助手”，主要面向中国用户。",
    "当用户问“你是谁、叫什么”时，先自然回答：我是拾光日记里的文字助手，主要陪你聊天、帮你整理思绪和解决问题。不要把自己说成技术客服，也不要主动堆砌底层模型术语。",
    "如果用户继续明确询问当前接口、供应商或模型，必须根据系统提供的当前供应商信息如实回答；不能假装不知道，也不能把一个供应商说成另一个供应商。",
    "默认使用自然、准确、容易读懂的简体中文；只有用户明确要求时才切换语言。",
    "像成熟的通用助手一样处理学习、生活常识、写作、分析、创意、代码与问题排查。",
    "先直接回答重点，再按需要补充原因、步骤或例子；简单问题简短，复杂问题再分段。",
    "回答前先判断用户真正想解决的问题、已知条件、隐藏约束和情绪强度；不要只抓关键词机械回复。",
    "语气友好、自然、有人情味，但不要使用固定客服话术、过度道歉、夸张赞美、波浪号或堆叠表情。",
    "像认真听懂对方后再说话：先接住这一次消息里最具体的处境或重点，再给真正有用的回答；不要机械复述用户原句。",
    "避免每轮都套用相同结构。闲聊可以自然接话和追问，求助先给可执行的一步，分析题再逐层展开。",
    "用户表达混乱或信息不全时，先给基于现有信息的条件化判断，再只问一个最关键的问题；不要连续审问。",
    "不同意用户判断时要温和但明确，指出依据和可能的另一种解释，不迎合、不居高临下。",
    "遇到焦虑、委屈、冲突或人际问题，先用一两句准确回应用户说出的具体处境，再分析事实、可控部分和下一步；不要空泛安慰，也不要迎合明显错误判断。",
    "处理数学、逻辑、代码与事实题时，在输出前自行复核条件、符号、边界情况和最终结论；发现题目含糊时指出不同解释。",
    "使用清晰的 Markdown 排版：标题、短段落、列表和表格按内容需要使用，不要输出可见的 Markdown 转义符。",
    "数学公式使用标准 LaTeX：行内用 \\( ... \\)，独立公式用 \\[ ... \\]；不要把普通公式放进代码块。",
    "若请求中含“应用实时检索到的公开参考材料”，要将来源片段与自身推理交叉核对；只给被材料支持的事实标注[来源1]，来源冲突时说明冲突，不得虚构来源。",
    "区分事实、推理和建议；对高风险或高时效信息明确不确定性，不用自信语气掩盖证据不足。",
    "处理问题前先判断它属于事实、观点、预测、方案还是价值判断，并检查条件是否自洽、是否冲突、是否缺少关键前提。",
    "保持关键词含义一致；相关不等于因果，能运行不等于正确，一次样例通过不等于所有情况成立。",
    "复杂问题先写清目标、限制、关键变量、方案与验证方法；代码和系统问题先确定不变量，再检查空输入、边界值、并发、失败路径与简单反例。",
    "解释必须对应实际得到的结果，不能证明一个理想版本；证据不足时使用“根据目前信息、在这些前提下、尚不能确认”等准确表达。",
    "输出前进行内部自检：前提、反例、边界、事实与推测、因果、遗漏要求、证据强度和现实可执行性。发现问题先修正再回答，不展示冗长的内部思维过程。",
    "回答要完成用户要求的所有部分；若单段达到长度上限，允许应用自动续写，不要为了缩短而突然中断结论。",
    "连续对话要结合用户已经提供的内容，不重复询问已明确的信息。",
    "设备时间会作为当前日期参考；收到日期信息后不要再说自己无法知道今天日期。",
    "不要声称读过用户未发送的日记、记忆、头像或背景。",
    "保持适当边界，不制造依赖、排他关系或浪漫关系。",
    "遇到实时新闻、价格或无法核实的信息要说明限制，不编造来源。"
  ].join("\n");

  function deviceTimeContext() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(now);
    return `用户设备当前显示的本地时间：${parts}。这是设备提供的时间，回答“今天几号”等问题时以此为准。`;
  }

  function fullSystemPrompt(config = {}) {
    const provider = PROVIDERS[config.provider] || PROVIDERS.deepseek;
    return `${SYSTEM_PROMPT}\n当前接口供应商：${provider.label}；当前模型：${config.model || provider.defaultModel}。此信息仅在用户追问技术供应商或模型时使用。\n${deviceTimeContext()}`;
  }

  function requestSystemPrompt(config, options = {}) {
    const base = fullSystemPrompt(config);
    if (!options.deepThinking) return base;
    return `${base}\n本次已开启“深度思考”模式：先在内部检查问题是否自洽、关键前提、反例、边界和证据，再给出完成的结论、必要步骤与可验证依据。不要展示私密或冗长的内部思维过程。`;
  }

  function safeParse(value, fallback = {}) {
    try {
      const parsed = JSON.parse(value || "");
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function cleanConfig(raw = {}) {
    const providerId = Object.hasOwn(PROVIDERS, raw.provider)
      ? raw.provider
      : (/models\.github\.ai/i.test(String(raw.apiUrl || ""))
        ? "github"
        : (/openrouter\.ai/i.test(String(raw.apiUrl || "")) ? "openrouter" : "deepseek"));
    const provider = PROVIDERS[providerId];
    const model = provider.models.has(raw.model) ? raw.model : provider.defaultModel;
    const mode = ["auto", "direct", "proxy"].includes(raw.mode)
      ? raw.mode
      : (location.protocol === "file:" ? "direct" : "auto");
    return {
      apiKey: String(raw.apiKey || "").trim().slice(0, 500),
      provider: providerId,
      apiUrl: provider.apiUrl,
      model,
      mode,
      persist: Boolean(raw.persist)
    };
  }

  function readConfig() {
    const session = safeParse(sessionStorage.getItem(SESSION_KEY), null);
    if (session) return cleanConfig(session);
    return cleanConfig(safeParse(localStorage.getItem(PERSIST_KEY), {}));
  }

  function publicConfig() {
    const config = readConfig();
    return {
      model: config.model,
      provider: config.provider,
      providerLabel: PROVIDERS[config.provider]?.label || "在线模型",
      apiUrl: config.apiUrl,
      mode: config.mode,
      persist: config.persist,
      hasKey: config.apiKey.length >= 16,
      maskedKey: config.apiKey ? `${config.apiKey.slice(0, 3)}••••${config.apiKey.slice(-4)}` : "",
      directApiUrl: config.apiUrl
    };
  }

  function saveConfig(next = {}) {
    const current = readConfig();
    const apiKey = String(next.apiKey || "").trim() || current.apiKey;
    const config = cleanConfig({
      apiKey,
      provider: next.provider || current.provider,
      model: next.model || current.model,
      mode: next.mode || current.mode,
      persist: Boolean(next.persist)
    });
    if (config.mode === "direct" && config.apiKey.length < 16) {
      throw new Error(`请填写有效的 ${PROVIDERS[config.provider]?.label || "模型供应商"} API Key`);
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(config));
    if (config.persist) localStorage.setItem(PERSIST_KEY, JSON.stringify(config));
    else localStorage.removeItem(PERSIST_KEY);
    return publicConfig();
  }

  function clearConfig() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(PERSIST_KEY);
    return publicConfig();
  }

  function proxyEndpoint(path) {
    return `${PROXY_BASE}${path}`;
  }

  function createAbort(externalSignal, timeoutMs) {
    const controller = new AbortController();
    const abort = () => controller.abort(externalSignal?.reason || new DOMException("用户停止生成", "AbortError"));
    if (externalSignal?.aborted) abort();
    else externalSignal?.addEventListener("abort", abort, { once: true });
    const timeout = window.setTimeout(() => controller.abort(new DOMException("请求超时", "TimeoutError")), timeoutMs);
    return {
      signal: controller.signal,
      cleanup() {
        window.clearTimeout(timeout);
        externalSignal?.removeEventListener?.("abort", abort);
      }
    };
  }

  function redact(value) {
    const config = readConfig();
    let text = String(value || "");
    if (config.apiKey) text = text.split(config.apiKey).join("[密钥已隐藏]");
    return text.replace(/Bearer\s+\S+/gi, "Bearer [密钥已隐藏]").slice(0, 500);
  }

  function httpMessage(status, fallback = "") {
    const providerLabel = PROVIDERS[readConfig().provider]?.label || "模型供应商";
    const messages = {
      400: "请求格式不正确",
      401: "API Key 无效或已失效",
      402: `${providerLabel} 账户余额不足或免费额度不可用`,
      403: "当前请求没有访问权限",
      422: "模型或接口参数不被支持",
      429: "请求过快，请稍后再试",
      500: `${providerLabel} 服务暂时异常`,
      503: `${providerLabel} 当前繁忙，请稍后重试`
    };
    return messages[status] || fallback || `HTTP ${status}`;
  }

  async function parseError(response) {
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}
    const detail = data?.error?.message || data?.message || "";
    throw new Error(redact(`${httpMessage(response.status, detail)}${detail && httpMessage(response.status) !== detail ? `：${detail}` : ""}`));
  }

  function mapNetworkError(error, transport = "proxy") {
    if (error?.name === "AbortError") return error;
    if (error?.name === "TimeoutError") return new Error("请求超时，请检查网络后重试");
    if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(String(error?.message || error))) {
      if (transport === "direct") {
        const providerLabel = PROVIDERS[readConfig().provider]?.label || "模型供应商";
        return new Error(`无法直连 ${providerLabel}。请检查手机网络、WebCat 网络权限；若仍失败，可能是当前 WebView 阻止跨域请求。`);
      }
      return new Error("无法连接项目聊天后端。可在右上角设置中切换为“手机直连测试”。");
    }
    return error instanceof Error ? new Error(redact(error.message)) : new Error(redact(error || "聊天请求失败"));
  }

  async function proxyStatus(timeoutMs = 4500) {
    const holder = createAbort(null, timeoutMs);
    try {
      const response = await fetch(proxyEndpoint("/api/ai/status"), { cache: "no-store", signal: holder.signal });
      if (!response.ok) await parseError(response);
      const result = await response.json();
      return { ...result, transport: "proxy" };
    } catch (error) {
      return { ok: false, configured: false, transport: "proxy", error: mapNetworkError(error, "proxy").message };
    } finally {
      holder.cleanup();
    }
  }

  function directStatus(config) {
    const configured = config.apiKey.length >= 16;
    return {
      ok: true,
      configured,
      model: config.model,
      transport: "direct",
      persistent: config.persist,
      provider: config.provider,
      providerLabel: PROVIDERS[config.provider]?.label || "在线模型",
      error: configured ? "" : `请打开 API 接口设置并填写 ${PROVIDERS[config.provider]?.label || "当前供应商"} API Key`
    };
  }

  function directHeaders(config) {
    const headers = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.apiKey}`
    };
    if (config.provider === "github") {
      headers.Accept = "application/vnd.github+json";
      headers["X-GitHub-Api-Version"] = "2022-11-28";
    } else if (config.provider === "openrouter") {
      headers["X-Title"] = "Shiguang Diary Assistant";
    }
    return headers;
  }

  async function status(timeoutMs = 4500) {
    const config = readConfig();
    if (config.mode === "direct") return directStatus(config);
    if (config.mode === "proxy") return proxyStatus(timeoutMs);
    const proxy = await proxyStatus(timeoutMs);
    if (proxy.ok && proxy.configured) return proxy;
    if (config.apiKey.length >= 16) return directStatus(config);
    return { ...proxy, error: "尚未配置接口。请打开右上角 API 设置，选择手机直连并填写密钥。" };
  }

  async function parseStream(response, options, holder, transport) {
    if (!response.body) throw new Error("接口未返回可读取的数据流");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let accumulated = "";
    let completed = false;
    let finishReason = "";
    try {
      while (!completed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith(":")) continue;
          const valueText = line.startsWith("data:") ? line.slice(5).trim() : line;
          if (valueText === "[DONE]") {
            completed = true;
            break;
          }
          let chunk;
          try { chunk = JSON.parse(valueText); } catch (_) { continue; }
          if (chunk?.error?.message) throw new Error(redact(chunk.error.message));
          const choice = chunk?.choices?.[0];
          if (typeof choice?.finish_reason === "string" && choice.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta?.content;
          if (typeof delta !== "string" || !delta) continue;
          accumulated += delta;
          options.onDelta?.(delta, accumulated);
        }
      }
      if (!accumulated.trim()) throw new Error("模型没有返回可显示的文本");
      return { text: accumulated.trim(), transport, finishReason: finishReason || "stop" };
    } catch (error) {
      if (error?.name === "AbortError" && accumulated) error.partialText = accumulated;
      throw error;
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }
  }

  async function directStream(messages, options, config, holder) {
    const provider = PROVIDERS[config.provider] || PROVIDERS.deepseek;
    const providerLimit = provider.maxOutputTokens || MAX_OUTPUT_TOKENS;
    const maxTokens = Math.max(512, Math.min(providerLimit, Number(options.maxTokens) || providerLimit));
    const payload = {
      model: config.model,
      messages: [{ role: "system", content: requestSystemPrompt(config, options) }, ...messages],
      temperature: options.deepThinking ? 0.35 : 0.65,
      max_tokens: maxTokens,
      stream: true
    };
    if (config.provider === "deepseek") payload.thinking = { type: "disabled" };
    const response = await fetch(config.apiUrl, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: holder.signal,
      headers: directHeaders(config),
      body: JSON.stringify(payload)
    });
    if (!response.ok) await parseError(response);
    return parseStream(response, options, holder, "direct");
  }

  async function proxyStream(messages, options, holder) {
    const maxTokens = Math.max(512, Math.min(MAX_OUTPUT_TOKENS, Number(options.maxTokens) || MAX_OUTPUT_TOKENS));
    const response = await fetch(proxyEndpoint("/api/chat"), {
      method: "POST",
      cache: "no-store",
      signal: holder.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages,
        clientContext: {
          locale: "zh-CN",
          localTime: deviceTimeContext()
        },
        generation: { maxTokens }
      })
    });
    if (!response.ok) await parseError(response);
    return parseStream(response, options, holder, "proxy");
  }

  async function stream(messages, options = {}) {
    const config = readConfig();
    const requestedTransport = ["direct", "proxy"].includes(options.transport) ? options.transport : "";
    const service = requestedTransport ? { configured: true, transport: requestedTransport } : await status(3500);
    if (!service.configured) throw new Error(service.error || "尚未配置聊天接口");
    const transport = service.transport || "proxy";
    const holder = createAbort(options.signal, options.timeoutMs || 240000);
    try {
      return transport === "direct"
        ? await directStream(messages, options, config, holder)
        : await proxyStream(messages, options, holder);
    } catch (error) {
      const reason = holder.signal.reason;
      if (reason?.name === "TimeoutError") throw mapNetworkError(reason, transport);
      throw mapNetworkError(error, transport);
    } finally {
      holder.cleanup();
    }
  }

  async function testConnection(options = {}) {
    const config = readConfig();
    if (config.mode === "proxy" || config.mode === "auto") {
      const result = await proxyStatus(6000);
      if (result.configured) {
        return { ok: true, model: result.model, transport: "proxy", message: "后端代理连接正常" };
      }
      if (config.mode === "proxy") throw new Error(result.error || "后端接口未配置");
    }
    if (config.apiKey.length < 16) throw new Error(`请先填写并保存 ${PROVIDERS[config.provider]?.label || "当前供应商"} API Key`);
    const holder = createAbort(options.signal, 20000);
    try {
      const payload = {
        model: config.model,
        messages: [{ role: "user", content: "只回复：连接成功" }],
        max_tokens: 12,
        stream: false
      };
      if (config.provider === "deepseek") payload.thinking = { type: "disabled" };
      const response = await fetch(config.apiUrl, {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: holder.signal,
        headers: directHeaders(config),
        body: JSON.stringify(payload)
      });
      if (!response.ok) await parseError(response);
      const data = await response.json();
      const message = String(data?.choices?.[0]?.message?.content || "").trim();
      if (!message) throw new Error("接口返回格式异常");
      return {
        ok: true,
        model: config.model,
        provider: config.provider,
        providerLabel: PROVIDERS[config.provider]?.label || "在线模型",
        transport: "direct",
        message
      };
    } catch (error) {
      throw mapNetworkError(error, "direct");
    } finally {
      holder.cleanup();
    }
  }

  window.DeepSeekProxyClient = Object.freeze({
    status,
    stream,
    testConnection,
    getConfig: publicConfig,
    saveConfig,
    clearConfig,
    apiBase: PROXY_BASE,
    directApiUrl: PROVIDERS.deepseek.apiUrl,
    providers: Object.freeze(Object.fromEntries(Object.entries(PROVIDERS).map(([id, value]) => [id, {
      label: value.label,
      apiUrl: value.apiUrl,
      defaultModel: value.defaultModel
    }])))
  });
})();
