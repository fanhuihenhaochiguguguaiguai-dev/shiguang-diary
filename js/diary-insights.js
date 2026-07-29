(function () {
  "use strict";
  if (window.ShiguangDiaryInsights) return;

  const state = { root: null, initialized: false, abort: null, resultText: "" };
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const bridge = () => window.DiaryAppBridge;
  const diaries = () => bridge()?.getDiaries?.() || [];
  function dateKey(date) { const d = new Date(date); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
  function startOfRange(range) {
    const now = new Date(); now.setHours(0,0,0,0);
    if (range === "week") { const day = (now.getDay()+6)%7; now.setDate(now.getDate()-day); }
    if (range === "month") now.setDate(1);
    if (range === "year") { now.setMonth(0,1); }
    return dateKey(now);
  }
  function selectRange(range) { const start = startOfRange(range); return diaries().filter(item => String(item.date || "") >= start).sort((a,b)=>String(a.date).localeCompare(String(b.date))); }
  function tokenize(text) {
    const raw = String(text || "").toLowerCase();
    const quoted = [...raw.matchAll(/[“"']([^”"']{2,30})[”"']/g)].map(match => match[1]);
    const cleaned = raw
      .replace(/[，。！？、；：,.!?;:]/g, " ")
      .replace(/请|帮我|我想|找到|找出|显示|查看|所有|几篇|日记|记录|什么时候|提到过|提到|第一次|最早|最近|总是|正在|有关|相关|内容|某个人|某件事|什么|去年|今年|上个月|这个月|本月|去年夏天|夜间|晚上|收藏|置顶|图片|照片/g, " ");
    const chunks = cleaned.match(/[\u4e00-\u9fff]{2,12}|[a-z0-9_-]{2,}/g) || [];
    const terms = [...quoted, ...chunks].map(term => term.trim()).filter(Boolean);
    return [...new Set(terms)].sort((a,b)=>b.length-a.length).slice(0,12);
  }
  function naturalSearch(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const now = new Date();
    let from = "", to = "";
    if (/上个月/.test(q)) { const d = new Date(now.getFullYear(), now.getMonth()-1, 1); from = dateKey(d); to = dateKey(new Date(d.getFullYear(), d.getMonth()+1, 0)); }
    else if (/这个月|本月/.test(q)) { from = dateKey(new Date(now.getFullYear(), now.getMonth(), 1)); to = dateKey(new Date(now.getFullYear(), now.getMonth()+1, 0)); }
    else if (/去年/.test(q)) { from = `${now.getFullYear()-1}-01-01`; to = `${now.getFullYear()-1}-12-31`; }
    else if (/去年夏天/.test(q)) { from = `${now.getFullYear()-1}-06-01`; to = `${now.getFullYear()-1}-08-31`; }
    else if (/今年/.test(q)) { from = `${now.getFullYear()}-01-01`; to = `${now.getFullYear()}-12-31`; }
    else if (/最近/.test(q)) { const d = new Date(now); d.setDate(d.getDate()-90); from = dateKey(d); }
    const wantFavorite = /收藏/.test(q), wantPinned = /置顶/.test(q), wantImage = /图片|照片/.test(q), wantNight = /夜间|晚上|深夜/.test(q), wantFirst = /第一次|最早/.test(q);
    const moodWords = [/开心|快乐|高兴/.test(q) ? "开心" : "", /焦虑|烦恼|担心/.test(q) ? "焦虑" : "", /低落|难过|伤心/.test(q) ? "低落" : ""].filter(Boolean);
    const stop = new Set(["日记","记录","找到","找出","显示","所有","几篇","什么时候","我","的","最","最近","内容","提到过","第一次","有关","相关","上个月","这个月","本月","去年","今年","夜间","晚上","收藏","置顶","图片","照片","烦恼什么"]);
    const terms = tokenize(q).filter(term => !stop.has(term) && term.length > 1);
    return diaries().map(diary => {
      if (from && String(diary.date || "") < from) return null;
      if (to && String(diary.date || "") > to) return null;
      if (wantFavorite && !diary.isFavorite) return null;
      if (wantPinned && !diary.isPinned) return null;
      if (wantImage && !(diary.images || []).length && !String(diary.contentHtml || "").includes("data-asset-id")) return null;
      if (wantNight) { const hour = new Date(diary.confirmedAt || diary.createdAt || "").getHours(); if (!(hour >= 18 || hour < 6)) return null; }
      if (moodWords.length && !moodWords.some(word => String(diary.mood || "").includes(word) || String(diary.content || "").includes(word))) return null;
      const haystack = [diary.title, diary.content, diary.location, diary.weather, diary.mood, diary.notebook, ...(diary.tags || [])].join(" ").toLowerCase();
      let score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? (String(diary.title || "").toLowerCase().includes(term) ? 5 : 2) : 0), 0);
      if (!terms.length) score = 1;
      if (diary.isFavorite) score += .3;
      return score > 0 ? { diary, score } : null;
    }).filter(Boolean).sort((a,b)=>wantFirst ? String(a.diary.date).localeCompare(String(b.diary.date)) : (b.score-a.score || String(b.diary.date).localeCompare(String(a.diary.date)))).map(item => item.diary);
  }
  function computeLocalReview(items) {
    const totalWords = items.reduce((sum,item)=>sum+String(item.content||"").replace(/\s/g,"").length,0);
    const moods = new Map(), tags = new Map(), notebooks = new Map();
    items.forEach(item => { if(item.mood)moods.set(item.mood,(moods.get(item.mood)||0)+1); (item.tags||[]).forEach(tag=>tags.set(tag,(tags.get(tag)||0)+1)); if(item.notebook)notebooks.set(item.notebook,(notebooks.get(item.notebook)||0)+1); });
    const top = map => [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
    return { count: items.length, totalWords, moods: top(moods), tags: top(tags), notebooks: top(notebooks), first: items[0]?.date || "", last: items[items.length-1]?.date || "" };
  }
  function createUI() {
    if (document.getElementById("diaryInsightsRoot")) { state.root = document.getElementById("diaryInsightsRoot"); return; }
    const root=document.createElement("div"); root.id="diaryInsightsRoot"; root.className="diary-insights-root"; root.setAttribute("aria-hidden","true");
    root.innerHTML=`
      <div class="diary-insights-mask" data-insights-close></div>
      <section class="diary-insights-panel" role="dialog" aria-modal="true" aria-labelledby="diaryInsightsTitle">
        <header><button data-insights-close type="button">返回</button><div><strong id="diaryInsightsTitle">日记洞察与智能搜索</strong><span>所有结果都链接到真实日记</span></div><button id="insightsStop" type="button" hidden>停止</button></header>
        <section class="insights-search"><h3>自然语言搜索</h3><form id="insightsSearchForm"><input id="insightsSearchInput" placeholder="例如：找出上个月和实习有关的收藏日记"><button type="submit">搜索</button></form><div id="insightsSearchResults"></div></section>
        <section class="insights-relations"><h3>本地关系索引</h3><p>只根据真实标签、地点、日记本和原文中明确出现的 @人物 建立索引，不猜测隐含关系。</p><div id="insightsEntityChips"></div><div id="insightsEntityTimeline"></div></section>
        <section class="insights-review"><h3>主动生成回顾</h3><div class="insights-review-controls"><select id="insightsRange"><option value="week">本周</option><option value="month">本月</option><option value="year">今年</option></select><button id="insightsLocalReview" type="button">本地统计</button><button id="insightsAiReview" type="button">AI 回顾</button></div><p>AI 回顾只会在你点击后发送所选范围的日记文字；未配置在线 AI 时不会伪造智能分析。</p><div id="insightsReviewResult"></div></section>
      </section>`;
    document.body.appendChild(root); state.root=root;
    root.addEventListener("click",event=>{ if(event.target.closest("[data-insights-close]"))close(); const id=event.target.closest("[data-insights-diary]")?.dataset.insightsDiary; if(id){close(); bridge()?.openDiary?.(id);} const entity=event.target.closest("[data-insights-entity]")?.dataset.insightsEntity; if(entity) renderEntityTimeline(entity); });
    root.querySelector("#insightsSearchForm").addEventListener("submit",event=>{event.preventDefault();renderSearch(root.querySelector("#insightsSearchInput").value);});
    root.querySelector("#insightsLocalReview").addEventListener("click",renderLocalReview);
    root.querySelector("#insightsAiReview").addEventListener("click",renderAiReview);
    root.querySelector("#insightsStop").addEventListener("click",()=>state.abort?.abort());
  }
  function buildEntityIndex() {
    const map = new Map();
    const add = (type, value, diary) => {
      const clean = String(value || "").trim(); if (!clean) return;
      const key = `${type}：${clean}`;
      if (!map.has(key)) map.set(key, []);
      if (!map.get(key).some(item => item.id === diary.id)) map.get(key).push(diary);
    };
    diaries().forEach(diary => {
      (diary.tags || []).forEach(tag => add("标签", tag, diary));
      add("地点", diary.location, diary); add("日记本", diary.notebook, diary);
      const text = `${diary.title || ""} ${diary.content || ""}`;
      [...text.matchAll(/@([\u4e00-\u9fffA-Za-z0-9_-]{1,20}?)(?=一起|说|聊|去|来|在|，|。|、|；|：|\s|$)/g)].forEach(match => add("人物", match[1], diary));
    });
    return [...map.entries()].map(([name, items]) => ({ name, items: items.sort((a,b)=>String(a.date).localeCompare(String(b.date))) })).sort((a,b)=>b.items.length-a.items.length || a.name.localeCompare(b.name,"zh-CN"));
  }
  function renderEntityIndex() {
    const node = state.root?.querySelector("#insightsEntityChips"); if (!node) return;
    const entities = buildEntityIndex().slice(0,30);
    node.innerHTML = entities.length ? entities.map(item => `<button type="button" data-insights-entity="${esc(item.name)}">${esc(item.name)} <small>${item.items.length}</small></button>`).join("") : '<span class="insights-empty">添加标签、地点或在原文中使用 @名字 后，这里会形成真实索引。</span>';
    state.root.querySelector("#insightsEntityTimeline").innerHTML = "";
  }
  function renderEntityTimeline(name) {
    const entity = buildEntityIndex().find(item => item.name === name); const node = state.root.querySelector("#insightsEntityTimeline");
    if (!entity) { node.innerHTML = ""; return; }
    node.innerHTML = `<h4>${esc(name)} · ${entity.items.length} 篇</h4>${entity.items.map(item => `<button data-insights-diary="${esc(item.id)}" type="button"><time>${esc(item.date || "")}</time><span>${esc(item.title || "未命名日记")}</span><i>›</i></button>`).join("")}`;
  }
  function renderSearch(query) {
    const results=naturalSearch(query); const node=state.root.querySelector("#insightsSearchResults");
    node.innerHTML=results.length?`<p>找到 ${results.length} 篇真实日记</p><div>${results.slice(0,100).map(item=>`<button data-insights-diary="${esc(item.id)}" type="button"><time>${esc(item.date||"")}</time><span><b>${esc(item.title||"未命名日记")}</b><small>${esc(String(item.content||"").replace(/\s+/g," ").slice(0,90)||"没有正文")}</small></span><i>›</i></button>`).join("")}</div>`:'<div class="insights-empty">没有找到符合条件的真实日记。</div>';
  }
  function renderLocalReview() {
    const range=state.root.querySelector("#insightsRange").value; const items=selectRange(range); const stats=computeLocalReview(items); const node=state.root.querySelector("#insightsReviewResult");
    if(!items.length){node.innerHTML='<div class="insights-empty">所选时间范围内还没有日记。</div>';return;}
    node.innerHTML=`<article><b>本地真实统计</b><p>${esc(stats.first)} 至 ${esc(stats.last)}，共 ${stats.count} 篇、${stats.totalWords.toLocaleString("zh-CN")} 字。</p><p>常见心情：${stats.moods.map(([v,n])=>`${esc(v)} ${n}次`).join("、")||"未记录"}</p><p>常用标签：${stats.tags.map(([v,n])=>`#${esc(v)} ${n}次`).join("、")||"暂无标签"}</p></article>`;
  }
  async function renderAiReview() {
    const client=window.ShiguangPetAIClient; const config=client?.loadConfig?.();
    if(!client?.isConfigured?.(config)) return bridge()?.notify?.("请先在桌宠聊天设置中配置在线 AI；当前不会伪造智能回顾");
    const range=state.root.querySelector("#insightsRange").value; const items=selectRange(range);
    if(!items.length)return bridge()?.notify?.("所选范围没有日记");
    const okay=window.AppDialog?.confirm?await window.AppDialog.confirm(`将主动发送所选范围内 ${items.length} 篇日记的文字片段，用于生成回顾。不会发送头像、背景或其他历史日记。`,{title:"授权 AI 回顾",confirmText:"允许本次发送"}):window.confirm("允许本次发送所选日记？");
    if(okay===false)return;
    const content=items.slice(-60).map((item,index)=>`【日记${index+1}】\n日期：${item.date}\n标题：${item.title||"未命名"}\n心情：${item.mood||"未记录"}\n标签：${(item.tags||[]).join("、")}\n原文：${String(item.content||"").slice(0,2400)}`).join("\n\n").slice(0,70000);
    const node=state.root.querySelector("#insightsReviewResult"); node.innerHTML='<article><b>AI 回顾生成中</b><p id="insightsStreamText"></p></article>';
    const stream=state.root.querySelector("#insightsStreamText"); state.abort=new AbortController(); state.root.querySelector("#insightsStop").hidden=false; state.resultText="";
    try{
      const result=await client.requestStream({userText:`请严格根据以下用户主动授权的真实日记，生成${range==="week"?"本周":range==="month"?"本月":"年度"}回顾。请区分明确事实与推测，包含：主要事件、心情变化、持续关注、已完成事项、值得重读的日记日期。无法确定的内容明确说明。\n\n${content}`,recentMessages:[],profile:{nickname:window.ProfileCenter?.getProfile?.()?.nickname||"用户",callName:"你"},currentView:"insights",currentDiary:null,memories:[],mode:"review"},{signal:state.abort.signal,onDelta:(_,full)=>{state.resultText=full;stream.textContent=full;}});
      stream.textContent=result.text;
    }catch(error){ if(error?.name==="AbortError"){stream.textContent=state.resultText||"已停止生成。";}else{stream.textContent=`生成失败：${error.message||"接口异常"}`;} }
    finally{state.abort=null;state.root.querySelector("#insightsStop").hidden=true;}
  }
  function open(){init();state.root.classList.add("is-open");state.root.setAttribute("aria-hidden","false");document.body.classList.add("diary-insights-open");renderEntityIndex();}
  function close(){state.abort?.abort();state.root?.classList.remove("is-open");state.root?.setAttribute("aria-hidden","true");document.body.classList.remove("diary-insights-open");}
  function init(){if(state.initialized)return;state.initialized=true;createUI();document.getElementById("diaryInsightsOpen")?.addEventListener("click",open);}
  window.ShiguangDiaryInsights=Object.freeze({init,open,close,search:naturalSearch,buildEntityIndex,localReview:range=>computeLocalReview(selectRange(range))});
  document.addEventListener("DOMContentLoaded",init,{once:true});
})();
