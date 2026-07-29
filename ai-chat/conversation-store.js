(function () {
  "use strict";
  if (window.AIChatConversationStore) return;

  const STORAGE_KEY = "shiguang-fullscreen-chat-v1";
  const VERSION = 2;
  const MAX_MESSAGE_CHARS = 1500000;
  const MAX_DRAFT_CHARS = 60000;

  function id(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function safeParse(value, fallback) {
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }

  function freshSession() {
    const now = new Date().toISOString();
    return {
      id: id("session"),
      title: "新会话",
      createdAt: now,
      updatedAt: now,
      draft: "",
      contextStartIndex: 0,
      messages: []
    };
  }

  function normalizeMessage(message) {
    if (!message || !["user", "assistant"].includes(message.role)) return null;
    const sources = Array.isArray(message.sources) ? message.sources
      .filter(item => item?.title && /^https:\/\//.test(String(item.url || "")))
      .slice(0, 8)
      .map(item => ({
        title: String(item.title).slice(0, 120),
        url: String(item.url).slice(0, 1000),
        provider: String(item.provider || "公开来源").slice(0, 50)
      })) : [];
    return {
      id: String(message.id || id("message")),
      role: message.role,
      content: String(message.content || "").slice(0, MAX_MESSAGE_CHARS),
      status: ["done", "streaming", "stopped", "failed"].includes(message.status) ? message.status : "done",
      error: String(message.error || "").slice(0, 500),
      sources,
      createdAt: message.createdAt || new Date().toISOString()
    };
  }

  function normalizeSession(session) {
    const fallback = freshSession();
    const messages = Array.isArray(session?.messages)
      ? session.messages.map(normalizeMessage).filter(Boolean)
      : [];
    const contextStartIndex = Math.max(0, Math.min(messages.length, Number(session?.contextStartIndex) || 0));
    return {
      id: String(session?.id || fallback.id),
      title: String(session?.title || "新会话").slice(0, 36),
      createdAt: session?.createdAt || fallback.createdAt,
      updatedAt: session?.updatedAt || fallback.updatedAt,
      draft: String(session?.draft || "").slice(0, MAX_DRAFT_CHARS),
      contextStartIndex,
      messages
    };
  }

  function loadState() {
    const raw = safeParse(localStorage.getItem(STORAGE_KEY), {}) || {};
    let sessions = Array.isArray(raw.sessions) ? raw.sessions.map(normalizeSession) : [];
    if (!sessions.length) sessions = [freshSession()];
    const activeId = sessions.some(session => session.id === raw.activeId) ? raw.activeId : sessions[0].id;
    return { version: VERSION, activeId, sessions };
  }

  const state = loadState();

  function save() {
    state.version = VERSION;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return getState();
  }

  function getState() {
    return JSON.parse(JSON.stringify(state));
  }

  function active() {
    return state.sessions.find(session => session.id === state.activeId) || state.sessions[0];
  }

  function contextMessages() {
    const session = active();
    return session.messages.slice(Math.max(0, session.contextStartIndex || 0));
  }

  function list() {
    return [...state.sessions]
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map(session => ({
        id: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        messageCount: session.messages.length,
        preview: String([...session.messages].reverse().find(message => message.content)?.content || "").replace(/\s+/g, " ").slice(0, 60)
      }));
  }

  function newSession() {
    const session = freshSession();
    state.sessions.unshift(session);
    state.activeId = session.id;
    save();
    return session;
  }

  function switchSession(sessionId) {
    if (!state.sessions.some(session => session.id === sessionId)) return active();
    state.activeId = sessionId;
    save();
    return active();
  }

  function setDraft(value) {
    const session = active();
    session.draft = String(value || "").slice(0, MAX_DRAFT_CHARS);
    session.updatedAt = new Date().toISOString();
    save();
    return session.draft;
  }

  function appendMessage(role, content, extra = {}) {
    const session = active();
    const message = normalizeMessage({
      id: id("message"),
      role,
      content,
      status: extra.status || "done",
      error: extra.error || "",
      sources: extra.sources || [],
      createdAt: new Date().toISOString()
    });
    session.messages.push(message);
    if (role === "user" && session.title === "新会话") {
      session.title = String(content || "").replace(/\s+/g, " ").trim().slice(0, 24) || "新会话";
    }
    session.updatedAt = new Date().toISOString();
    save();
    return message;
  }

  function updateMessage(messageId, patch = {}) {
    const session = active();
    const message = session.messages.find(item => item.id === messageId);
    if (!message) return null;
    if ("content" in patch) message.content = String(patch.content || "").slice(0, MAX_MESSAGE_CHARS);
    if ("status" in patch && ["done", "streaming", "stopped", "failed"].includes(patch.status)) message.status = patch.status;
    if ("error" in patch) message.error = String(patch.error || "").slice(0, 500);
    if ("sources" in patch) message.sources = normalizeMessage({ ...message, sources: patch.sources })?.sources || [];
    session.updatedAt = new Date().toISOString();
    save();
    return message;
  }

  function removeMessage(messageId) {
    const session = active();
    const index = session.messages.findIndex(message => message.id === messageId);
    session.messages = session.messages.filter(message => message.id !== messageId);
    if (index >= 0 && index < session.contextStartIndex) session.contextStartIndex = Math.max(0, session.contextStartIndex - 1);
    session.updatedAt = new Date().toISOString();
    save();
  }

  function removeAfter(messageId) {
    const session = active();
    const index = session.messages.findIndex(message => message.id === messageId);
    if (index >= 0) {
      session.messages = session.messages.slice(0, index + 1);
      session.contextStartIndex = Math.min(session.contextStartIndex, session.messages.length);
    }
    session.updatedAt = new Date().toISOString();
    save();
  }

  function clearCurrent() {
    const session = active();
    session.messages = [];
    session.draft = "";
    session.contextStartIndex = 0;
    session.title = "新会话";
    session.updatedAt = new Date().toISOString();
    save();
  }

  function clearAll() {
    const session = freshSession();
    state.sessions = [session];
    state.activeId = session.id;
    save();
    return session;
  }

  function resetContext() {
    const session = active();
    session.contextStartIndex = session.messages.length;
    session.updatedAt = new Date().toISOString();
    save();
    return session;
  }

  function deleteCurrent() {
    const currentId = state.activeId;
    state.sessions = state.sessions.filter(session => session.id !== currentId);
    if (!state.sessions.length) state.sessions = [freshSession()];
    state.activeId = [...state.sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0].id;
    save();
    return active();
  }

  function deleteSession(sessionId) {
    const target = String(sessionId || "");
    if (!state.sessions.some(session => session.id === target)) return active();
    state.sessions = state.sessions.filter(session => session.id !== target);
    if (!state.sessions.length) state.sessions = [freshSession()];
    if (state.activeId === target) {
      state.activeId = [...state.sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0].id;
    }
    save();
    return active();
  }

  window.AIChatConversationStore = Object.freeze({
    getState,
    active,
    contextMessages,
    list,
    newSession,
    switchSession,
    setDraft,
    appendMessage,
    updateMessage,
    removeMessage,
    removeAfter,
    clearCurrent,
    clearAll,
    resetContext,
    deleteCurrent,
    deleteSession
  });
})();
