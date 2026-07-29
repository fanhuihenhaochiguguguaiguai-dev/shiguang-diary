import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(ROOT, ".env.local");
const PORT = Number(process.env.PORT || 8787);
const OFFICIAL_DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const ALLOWED_MODELS = new Set(["deepseek-v4-flash", "deepseek-v4-pro"]);
const rateLimits = new Map();

function loadLocalEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  const lines = fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]]) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[match[1]] = value;
  }
}

loadLocalEnv();

function currentConfig() {
  const apiKey = String(process.env.DEEPSEEK_API_KEY || "").trim();
  const requestedModel = String(process.env.DEEPSEEK_MODEL || "deepseek-v4-flash").trim();
  return {
    apiKey,
    model: ALLOWED_MODELS.has(requestedModel) ? requestedModel : "deepseek-v4-flash"
  };
}

function upstreamUrl() {
  const value = String(process.env.DEEPSEEK_API_URL || OFFICIAL_DEEPSEEK_URL).trim();
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.toString() : OFFICIAL_DEEPSEEK_URL;
  } catch (_) {
    return OFFICIAL_DEEPSEEK_URL;
  }
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(data);
}

function friendlyError(status, fallback = "") {
  return ({
    400: "DeepSeek 请求格式不正确",
    401: "DeepSeek API Key 无效或已失效",
    402: "DeepSeek 账户余额不足",
    422: "DeepSeek 模型或请求参数不正确",
    429: "请求过快，请稍后再试",
    500: "DeepSeek 服务暂时异常",
    503: "DeepSeek 当前繁忙，请稍后再试"
  })[status] || fallback || `DeepSeek 请求失败（HTTP ${status}）`;
}

async function readJson(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw new Error("请求内容过大");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try { return raw ? JSON.parse(raw) : {}; }
  catch (_) { throw new Error("请求不是有效 JSON"); }
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) throw new Error("messages 必须是数组");
  const cleaned = input
    .filter(item => item && ["user", "assistant"].includes(item.role))
    .map(item => ({ role: item.role, content: String(item.content || "").trim().slice(0, 120000) }))
    .filter(item => item.content);
  const messages = [];
  let usedChars = 0;
  for (let index = cleaned.length - 1; index >= 0 && messages.length < 256; index -= 1) {
    const item = cleaned[index];
    const remaining = 160000 - usedChars;
    if (remaining <= 0) break;
    const content = item.content.length > remaining ? item.content.slice(-remaining) : item.content;
    messages.unshift({ role: item.role, content });
    usedChars += content.length;
  }
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new Error("最后一条消息必须来自用户");
  return messages;
}

function allowRequest(req) {
  const ip = req.socket.remoteAddress || "local";
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const limit = 200;
  const recent = (rateLimits.get(ip) || []).filter(time => now - time < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  rateLimits.set(ip, recent);
  return true;
}

const SYSTEM_PROMPT = [
  "你是“拾光日记文字助手”，主要面向中国用户。",
  "用户问你是谁时，先自然说明你是拾光日记里的文字助手，主要陪用户聊天、整理思绪并解决问题。若继续追问技术供应商或模型，要如实说明当前后端使用 DeepSeek，不能假装不知道或冒充其他产品。",
  "默认使用自然、准确、容易读懂的简体中文；只有用户明确要求时才切换语言。",
  "像成熟的通用助手一样处理学习、生活常识、写作、分析、创意、代码与问题排查。",
  "先直接回答重点，再按需要补充原因、步骤或例子；简单问题简短，复杂问题再分段。",
  "回答前先判断用户真正想解决的问题、已知条件、隐藏约束和情绪强度；不要只抓关键词机械回复。",
  "语气友好、自然、有人情味，但避免客服套话、过度道歉、夸张赞美、波浪号和堆叠表情。",
  "遇到焦虑、委屈、冲突或人际问题，先准确回应具体处境，再分析事实、可控部分和下一步；不要空泛安慰或迎合错误判断。",
  "处理数学、逻辑、代码与事实题时，在输出前自行复核条件、符号、边界情况和最终结论；题目含糊时说明不同解释。",
  "使用清晰的 Markdown 排版；数学公式使用标准 LaTeX，行内用 \\( ... \\)，独立公式用 \\[ ... \\]，不要把普通公式放进代码块。",
  "若请求含应用实时检索材料，要把来源片段与自身推理交叉核对，只给被材料支持的事实标注[来源1]；来源冲突时说明，不得虚构来源。",
  "区分事实、推理和建议；高风险或高时效信息要说明不确定性，不用自信语气掩盖证据不足。",
  "回答前判断问题属于事实、观点、预测、方案还是价值判断，并检查自洽性、冲突、隐藏前提、概念混淆与缺失信息。",
  "保持关键词含义一致；相关不等于因果，能运行不等于正确，一次测试通过不等于所有情况成立。",
  "复杂问题先建立目标、限制、关键变量、方案、代价与验证方法；代码和系统问题先确定不变量，再检查空输入、边界、并发、失败路径和反例。",
  "解释必须对应实际内容，不能证明一个理想版本；信息不足时给条件化答案，不用想象填补事实。",
  "输出前内部复核前提、反例、边界、因果、事实与推测、遗漏要求、证据强度和现实可执行性；发现问题先修正，不展示冗长内部思维过程。",
  "完整回答用户要求；达到单段长度上限时允许应用自动续写，不要突然中断结论。",
  "连续对话要结合已提供的前文，不重复询问已经明确的信息。",
  "不得声称读取了用户的日记、头像、长期记忆或其他页面数据；当前请求只包含聊天消息。",
  "不编造事实或来源；不确定时明确说明。",
  "保持适当边界，不制造情感依赖，不模拟恋爱或排他关系。",
  "遇到可能造成伤害、违法或不适龄的请求时，保持克制并转向安全信息。"
].join("\n");

async function handleChat(req, res) {
  if (!allowRequest(req)) return json(res, 429, { error: { message: "本地请求过于频繁，请稍后再试" } });
  const { apiKey, model } = currentConfig();
  if (!apiKey) return json(res, 503, { error: { message: "后端尚未配置 DEEPSEEK_API_KEY" } });

  let payload;
  try { payload = await readJson(req); }
  catch (error) { return json(res, 400, { error: { message: error.message } }); }

  let messages;
  try { messages = sanitizeMessages(payload.messages); }
  catch (error) { return json(res, 422, { error: { message: error.message } }); }
  const localTime = String(payload?.clientContext?.localTime || "").trim().slice(0, 160);
  const runtimePrompt = localTime
    ? `${SYSTEM_PROMPT}\n${localTime}\n回答日期问题时以该设备时间为准。`
    : SYSTEM_PROMPT;
  const maxTokens = Math.max(512, Math.min(8192, Number(payload?.generation?.maxTokens) || 8192));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("上游请求超时", "TimeoutError")), 240000);
  res.on("close", () => {
    if (!res.writableEnded) controller.abort(new DOMException("客户端已断开", "AbortError"));
  });

  try {
    const upstream = await fetch(upstreamUrl(), {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: runtimePrompt }, ...messages],
        thinking: { type: "disabled" },
        temperature: 0.65,
        max_tokens: maxTokens,
        stream: true
      })
    });

    if (!upstream.ok) {
      const raw = await upstream.text();
      let details = "";
      try { details = JSON.parse(raw)?.error?.message || ""; } catch (_) {}
      const safeDetails = String(details).replace(/sk-[A-Za-z0-9_-]+/g, "[密钥已隐藏]").slice(0, 160);
      return json(res, upstream.status, { error: { message: `${friendlyError(upstream.status)}${safeDetails ? `：${safeDetails}` : ""}` } });
    }
    if (!upstream.body) return json(res, 502, { error: { message: "DeepSeek 未返回可读取的数据流" } });

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": "*"
    });
    const bodyStream = Readable.fromWeb(upstream.body);
    bodyStream.on("error", error => {
      if (!["AbortError", "TimeoutError"].includes(error?.name)) console.error("DeepSeek 数据流已中断");
      if (!res.writableEnded && !res.destroyed) res.end();
    });
    res.on("close", () => {
      if (!bodyStream.destroyed) bodyStream.destroy();
    });
    bodyStream.pipe(res);
  } catch (error) {
    if (res.headersSent) {
      const message = error?.name === "TimeoutError" ? "上游请求超时" : "与 DeepSeek 的连接已中断";
      res.write(`data: ${JSON.stringify({ error: { message } })}\n\n`);
      res.end();
    } else {
      const message = error?.name === "TimeoutError" ? "DeepSeek 请求超时" : "无法连接 DeepSeek 服务";
      json(res, 502, { error: { message } });
    }
  } finally {
    clearTimeout(timeout);
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};

function serveStatic(req, res) {
  const requestPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const relative = requestPath === "/" ? "index.html" : requestPath.replace(/^\/+/, "");
  if (relative.startsWith(".") || relative.includes("/.") || ["server.mjs", "package.json"].includes(relative)) {
    return json(res, 404, { error: { message: "资源不存在" } });
  }
  const resolved = path.resolve(ROOT, relative);
  if (!resolved.startsWith(`${ROOT}${path.sep}`) && resolved !== path.join(ROOT, "index.html")) return json(res, 403, { error: { message: "禁止访问" } });
  fs.stat(resolved, (error, stat) => {
    if (error || !stat.isFile()) return json(res, 404, { error: { message: "资源不存在" } });
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(resolved).toLowerCase()] || "application/octet-stream",
      "Cache-Control": /\.(?:html|js|css)$/i.test(resolved) ? "no-cache" : "public, max-age=3600"
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600"
    });
    return res.end();
  }
  if (req.method === "GET" && url.pathname === "/api/ai/status") {
    const { apiKey, model } = currentConfig();
    return json(res, 200, { ok: true, configured: Boolean(apiKey), provider: "deepseek", model, mode: "text-stream" });
  }
  if (req.method === "POST" && url.pathname === "/api/chat") return handleChat(req, res);
  if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: { message: "不支持的请求方法" } });
  return serveStatic(req, res);
});

server.listen(PORT, "127.0.0.1", () => {
  const { apiKey, model } = currentConfig();
  console.log(`拾光日记聊天服务：http://127.0.0.1:${PORT}`);
  console.log(`DeepSeek：${apiKey ? "已配置" : "未配置"} · ${model}`);
});
