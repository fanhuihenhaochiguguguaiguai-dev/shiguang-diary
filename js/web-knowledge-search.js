(function () {
  "use strict";
  if (window.ShiguangWebKnowledgeSearch) return;

  const PROJECTS = Object.freeze([
    { id: "zhwiki", name: "中文维基百科", endpoint: "https://zh.wikipedia.org/w/api.php" },
    { id: "zhwikinews", name: "中文维基新闻", endpoint: "https://zh.wikinews.org/w/api.php" }
  ]);

  function shouldSearch(query) {
    const text = String(query || "").trim();
    if (text.length < 3 || text.length > 1200) return false;
    if (/^(你好|嗨|在吗|谢谢|好的|嗯+|哈哈)[！!。.？?]*$/i.test(text)) return false;
    if (/^[\d\s+\-*/().%=×÷]+$/.test(text)) return false;
    return true;
  }

  function cleanQuery(query) {
    return String(query || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[#*_`>[\]{}\\|]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
  }

  function shouldSearchGitHub(query) {
    return /github|开源|源码|代码|仓库|项目|模型|软件|框架|库|插件|api|sdk|webview|android|javascript|python|java|react|vue/i.test(String(query || ""));
  }

  function buildUrl(project, query) {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: "0",
      gsrlimit: "3",
      prop: "extracts|info",
      exintro: "1",
      explaintext: "1",
      exchars: "900",
      inprop: "url",
      format: "json",
      formatversion: "2",
      origin: "*"
    });
    return `${project.endpoint}?${params}`;
  }

  async function searchProject(project, query, signal) {
    const response = await fetch(buildUrl(project, query), {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
      headers: { "Accept": "application/json" }
    });
    if (!response.ok) throw new Error(`${project.name}检索失败`);
    const payload = await response.json();
    return (payload?.query?.pages || [])
      .filter(page => page?.title && page?.extract)
      .map(page => ({
        title: String(page.title).slice(0, 100),
        url: String(page.fullurl || ""),
        snippet: String(page.extract).replace(/\s+/g, " ").trim().slice(0, 900),
        provider: project.name
      }))
      .filter(item => /^https:\/\//.test(item.url));
  }

  async function searchGitHub(query, signal) {
    if (!shouldSearchGitHub(query)) return [];
    const params = new URLSearchParams({
      q: query,
      per_page: "3",
      sort: "stars",
      order: "desc"
    });
    const response = await fetch(`https://api.github.com/search/repositories?${params}`, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
    if (!response.ok) throw new Error("GitHub 公开项目检索失败");
    const payload = await response.json();
    return (payload?.items || []).slice(0, 3).map(item => ({
      title: String(item.full_name || item.name || "GitHub 项目").slice(0, 100),
      url: /^https:\/\/github\.com\//.test(String(item.html_url || "")) ? String(item.html_url) : "",
      snippet: [
        String(item.description || "暂无项目简介").replace(/\s+/g, " ").trim().slice(0, 520),
        item.language ? `主要语言：${String(item.language).slice(0, 40)}` : "",
        Number.isFinite(item.stargazers_count) ? `Stars：${item.stargazers_count}` : "",
        item.updated_at ? `最近更新：${String(item.updated_at).slice(0, 10)}` : ""
      ].filter(Boolean).join("；"),
      provider: "GitHub 公开项目"
    })).filter(item => item.url);
  }

  async function search(query, options = {}) {
    if (!shouldSearch(query)) return { searched: false, sources: [], context: "" };
    const clean = cleanQuery(query);
    if (!clean) return { searched: false, sources: [], context: "" };
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abort = () => controller.abort(externalSignal?.reason || new DOMException("已停止", "AbortError"));
    if (externalSignal?.aborted) abort();
    else externalSignal?.addEventListener("abort", abort, { once: true });
    const timer = window.setTimeout(() => controller.abort(new DOMException("检索超时", "TimeoutError")), 6500);
    try {
      const tasks = [
        ...PROJECTS.map(project => searchProject(project, clean, controller.signal)),
        searchGitHub(clean, controller.signal)
      ];
      const settled = await Promise.allSettled(tasks);
      const sources = settled
        .flatMap(result => result.status === "fulfilled" ? result.value : [])
        .filter((item, index, list) => list.findIndex(candidate => candidate.url === item.url) === index)
        .slice(0, 5)
        .map((item, index) => ({ ...item, index: index + 1 }));
      const context = sources.length
        ? [
            "以下是应用刚刚从公开知识来源与 GitHub 公开项目检索到的参考片段。它们可能不完整、过时或存在编辑误差，项目热度也不等于质量；必须与题目条件和自身推理交叉核对。",
            ...sources.map(item => `[来源${item.index}] ${item.title}（${item.provider}）\n${item.snippet}\n链接：${item.url}`),
            "回答中若使用这些信息，请在相应陈述后标注[来源1]这类编号；未被来源支持的判断应明确写成推理或不确定信息。"
          ].join("\n\n")
        : "";
      return { searched: true, sources, context };
    } catch (error) {
      if (error?.name === "AbortError" && externalSignal?.aborted) throw error;
      return { searched: true, sources: [], context: "", error: error?.name === "TimeoutError" ? "公开知识检索超时" : "公开知识检索暂不可用" };
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener?.("abort", abort);
    }
  }

  window.ShiguangWebKnowledgeSearch = Object.freeze({ search, shouldSearch });
})();
