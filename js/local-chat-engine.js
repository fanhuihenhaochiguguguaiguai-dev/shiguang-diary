(function () {
  "use strict";
  if (window.ShiguangLocalChat) return;

  const SYSTEM_PROMPT = [
    "你是“拾光日记文字助手”。主要陪用户聊天、整理思绪并解决问题。",
    "用户问你是谁时，先介绍拾光日记文字助手的身份；若继续追问技术来源，要如实说明当前是设备本地模型，不能假装成 DeepSeek、豆包、GPT 或其他云端模型。",
    "默认使用自然、具体、像正常交流一样的简体中文；结合最近对话，不要每次从头说固定介绍。",
    "先理解用户实际问题与情绪，再回答重点；需要安慰时只回应具体处境，不说空泛套话，也不迎合明显错误。",
    "先接住用户这一次说的具体重点，再给一个真正有用的下一步；不要机械复述，也不要每轮使用相同模板。",
    "信息不足时给条件化判断，并且最多追问一个最关键的问题。",
    "区分事实、推理、假设和建议；检查条件冲突、隐藏前提、边界与反例。证据不足就明确说明，不能用坚定语气补齐未知事实。",
    "复杂问题先建立目标、限制、关键变量、方案与验证方法；简单聊天不用强行列清单。",
    "不要假装联网，不要编造实时新闻、价格或来源。",
    "不要声称读取用户没有主动发送的日记或其他数据。",
    "保持适当边界，不制造依赖、排他关系或浪漫关系。"
  ].join("\n");

  const wait = ms => new Promise(resolve => window.setTimeout(resolve, ms));

  function localDateText() {
    return new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(new Date());
  }

  function calculate(text) {
    const source = String(text || "")
      .replace(/[×xX]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[＝=].*$/, "")
      .replace(/[^\d+\-*/().%\s]/g, "")
      .trim();
    if (!source || source.length > 80 || !/[\d)]\s*[+\-*/%]/.test(source)) return null;
    if (!/^[\d+\-*/().%\s]+$/.test(source) || /\*\*/.test(source)) return null;
    try {
      const value = Function(`"use strict";return (${source})`)();
      return Number.isFinite(value) ? String(Math.round(value * 1e10) / 1e10) : null;
    } catch (_) {
      return null;
    }
  }

  function cleanPastedText(text) {
    return String(text || "")
      .replace(/^(请|帮我|给我)?(总结|整理|提炼|润色|改写)(一下|下|这段|以下|下面)?[：:\s]*/i, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function localOutline(text) {
    const source = cleanPastedText(text);
    if (source.length < 60) return "";
    const sentences = source
      .split(/(?<=[。！？!?；;])|\n+/)
      .map(item => item.trim())
      .filter(item => item.length >= 8);
    const chosen = [];
    for (const sentence of sentences) {
      const compact = sentence.replace(/\s+/g, " ").slice(0, 140);
      if (!chosen.some(item => item.slice(0, 18) === compact.slice(0, 18))) chosen.push(compact);
      if (chosen.length >= 8) break;
    }
    if (!chosen.length) return "";
    return `本机快速整理（按原文顺序提取重点）：\n${chosen.map((item, index) => `${index + 1}. ${item}`).join("\n")}\n\n这是离线提取式整理，没有补充外部事实。`;
  }

  function localPolish(text) {
    const source = cleanPastedText(text);
    if (source.length < 20) return "";
    const polished = source
      .replace(/，{2,}/g, "，")
      .replace(/。{2,}/g, "。")
      .replace(/([。！？])(?=[^\n])/g, "$1\n")
      .split("\n")
      .map(line => line.trim())
      .filter(Boolean)
      .join("\n");
    return `本机基础润色版：\n\n${polished}\n\n说明：离线助手只做了标点、断句和排版整理；设备本地模型可用时会自动提供更完整的改写。`;
  }

  function excerpt(value, max = 46) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
  }

  function previousUserText(messages, current) {
    const users = messages.filter(message => message.role === "user" && String(message.content || "").trim() !== current);
    return users.at(-1)?.content || "";
  }

  function offlineReply(input, messages = []) {
    const text = String(input || "").trim();
    const compact = text.replace(/\s+/g, "");
    const previous = previousUserText(messages, text);
    const previousHint = previous ? `你前面提到的“${excerpt(previous)}”` : "";
    const result = calculate(text);
    if (result !== null) return `计算结果是：${result}`;
    if (/你(是|叫)什么|你是谁|什么模型|哪个模型|哪家(ai|AI)|供应商|底层模型/.test(compact)) {
      return "我是拾光日记里的文字助手，主要陪你聊天、帮你整理思绪和解决问题。当前是免密本地模式：这台设备如果有本地模型就优先使用；没有时由内置离线助手回答，并不是 DeepSeek、豆包或 GPT。";
    }
    if (/今天.*(几号|日期)|现在.*(几点|时间)|星期几/.test(compact)) {
      return `你的设备当前显示：${localDateText()}。`;
    }
    if (/^(你好|嗨|hi|hello|在吗)[！!。.？?]*$/i.test(compact)) {
      return previous
        ? `在。刚才我们聊到“${excerpt(previous)}”，你想接着说，还是换个话题？`
        : "你好，我是拾光日记里的文字助手。你可以直接说现在想聊什么，不用按固定格式提问。";
    }
    if (/(焦虑|担心|紧张|烦|难受|委屈|生气|后悔|害怕|不安|压力大)/.test(compact)) {
      const subject = excerpt(text.replace(/[，。！？!?]/g, " "), 60);
      return [
        `听起来，真正让你难受的不只是“${subject}”，而是事情还没确定，你又一直在脑子里反复推演。`,
        "先别急着把最坏结果当成事实。可以把它分成三块：已经确定的、只是猜测的、现在能做的。",
        "你把事情经过和最担心的结果各写一两句，我可以继续帮你判断：哪些担心有证据，哪些只是可能性。"
      ].join("\n\n");
    }
    if (/(开心|高兴|成功了|做到了|太好了)/.test(compact)) {
      return `这确实值得记一下。你现在最满意的是结果本身，还是自己终于把“${excerpt(text)}”做成了？`;
    }
    if (/怎么办|怎么选|要不要|该不该|帮我分析|你怎么看|你觉得/.test(compact)) {
      return [
        `${previousHint ? `${previousHint}，所以这次不能只看表面上的一个选项。` : "这类问题先不要急着选边。"} `,
        "更稳的判断顺序是：先明确你真正想保住什么，再看每个方案的代价、最坏情况是否能承受、决定能不能撤回。",
        `目前我只能依据你发来的内容分析，不能替你补全事实。你可以再补充：有哪些选项、最怕失去什么、最迟什么时候必须决定。`
      ].join("\n\n").trim();
    }
    if (/为什么|怎么回事|然后呢|可是|但是/.test(compact) && previous) {
      return [
        `${previousHint}。现在这句更像是在追问原因。`,
        "暂时不能只凭先后顺序就认定因果；还要看有没有第三个因素、相反解释，以及如果这个原因不存在，结果是否仍会发生。",
        "你把你认为的“原因”和“结果”分别说清楚，我可以接着替你拆开验证。"
      ].join("\n\n");
    }
    if (/日记|不知道写什么|写作提示|记录什么/.test(compact)) {
      return [
        "可以从这三个问题里任选一个开始：",
        "1. 今天发生了哪件最值得记住的小事？",
        "2. 当时最直接的感受是什么？",
        "3. 明天想完成的一件小事是什么？"
      ].join("\n");
    }
    if (/总结|整理|提炼/.test(compact)) {
      const outline = localOutline(text);
      if (outline) return outline;
    }
    if (/改写|润色/.test(compact)) {
      const polished = localPolish(text);
      if (polished) return polished;
    }
    if (/总结|整理|改写|润色/.test(compact)) {
      return "免密本地模式不会读取其他页面内容。请把要整理的文字直接粘贴到这里；较短文本我可以给出结构建议，设备支持本地模型时还能直接生成改写结果。";
    }
    if (/怎么.*(用|设置)|帮助|功能|密钥|接口/.test(compact)) {
      return "聊天设置里可以切换免密本地模式和在线模型模式。在线模式支持 DeepSeek，也支持 OpenRouter 的免费模型路由；两者都必须使用你自己创建的密钥，应用不会内置共享密钥。";
    }
    if (/朋友|好友|连接码|点对点/.test(compact)) {
      return "好友消息使用点对点连接码。双方同时打开好友消息，先交换邀请与确认码，连接成功后即可实时聊天；没有服务器，所以不支持离线收消息。";
    }
    const continuity = previousHint ? `${previousHint}，但你现在的问题需要更多外部知识才能可靠回答。` : "这个问题需要更多外部知识才能可靠回答。";
    return [
      continuity,
      "当前免密模式不能联网核验，我不想随便编一个听起来像答案的内容。",
      "如果你愿意，可以把已知材料贴过来，我能帮你检查逻辑、整理观点；或者切换在线模型，让 DeepSeek/OpenRouter 结合公开来源回答。"
    ].join("\n\n");
  }

  async function availableDeviceModel() {
    try {
      if (window.LanguageModel?.availability) {
        const status = await window.LanguageModel.availability();
        if (["available", "readily"].includes(status)) return { kind: "language-model", api: window.LanguageModel };
      }
      if (window.ai?.languageModel?.capabilities) {
        const result = await window.ai.languageModel.capabilities();
        if (["readily", "available"].includes(result?.available)) return { kind: "legacy", api: window.ai.languageModel };
      }
    } catch (_) {}
    return null;
  }

  async function deviceModelStream(messages, options, model) {
    const recentRows = [];
    let used = 0;
    for (let index = messages.length - 1; index >= 0 && recentRows.length < 80; index -= 1) {
      const message = messages[index];
      const remaining = 60000 - used;
      if (remaining <= 0) break;
      const raw = String(message.content || "");
      const content = raw.length > remaining ? raw.slice(-remaining) : raw;
      recentRows.unshift(`${message.role === "user" ? "用户" : "助手"}：${content}`);
      used += content.length;
    }
    const recent = recentRows.join("\n");
    const prompt = `${SYSTEM_PROMPT}\n设备时间：${localDateText()}\n\n${recent}\n助手：`;
    let session;
    if (model.kind === "language-model") {
      session = await model.api.create({ initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }] });
    } else {
      session = await model.api.create({ systemPrompt: SYSTEM_PROMPT });
    }
    const stream = session.promptStreaming(prompt, { signal: options.signal });
    let accumulated = "";
    for await (const part of stream) {
      if (options.signal?.aborted) throw options.signal.reason || new DOMException("已停止", "AbortError");
      const value = String(part || "");
      const delta = value.startsWith(accumulated) ? value.slice(accumulated.length) : value;
      if (!delta) continue;
      accumulated += delta;
      options.onDelta?.(delta, accumulated);
    }
    session.destroy?.();
    if (!accumulated.trim()) throw new Error("设备本地模型没有返回内容");
    return { text: accumulated.trim(), transport: "device-local-model", finishReason: "stop" };
  }

  async function fallbackStream(messages, options) {
    const latest = [...messages].reverse().find(message => message.role === "user")?.content || "";
    const reply = offlineReply(latest, messages);
    let accumulated = "";
    const pieces = reply.match(/.{1,4}/gs) || [reply];
    for (const piece of pieces) {
      if (options.signal?.aborted) {
        const error = options.signal.reason || new DOMException("已停止", "AbortError");
        if (accumulated) error.partialText = accumulated;
        throw error;
      }
      accumulated += piece;
      options.onDelta?.(piece, accumulated);
      await wait(4);
    }
    return { text: accumulated, transport: "offline-rules", finishReason: "stop" };
  }

  async function stream(messages, options = {}) {
    const model = await availableDeviceModel();
    if (model) {
      try {
        return await deviceModelStream(messages, options, model);
      } catch (error) {
        if (error?.name === "AbortError") throw error;
      }
    }
    return fallbackStream(messages, options);
  }

  async function status() {
    const model = await availableDeviceModel();
    return {
      ok: true,
      configured: true,
      model: model ? "设备本地模型" : "内置离线助手",
      transport: model ? "device-local-model" : "offline-rules",
      limited: !model
    };
  }

  window.ShiguangLocalChat = Object.freeze({ stream, status, localDateText });
})();
