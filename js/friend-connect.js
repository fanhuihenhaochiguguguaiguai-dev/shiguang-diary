(function () {
  "use strict";
  if (window.FriendConnect) return;

  const PROFILE_KEY = "shiguang-friend-profile-v1";
  const CONTACTS_KEY = "shiguang-friend-contacts-v1";
  const MESSAGES_KEY = "shiguang-friend-messages-v1";
  const BLOCKED_KEY = "shiguang-friend-blocked-v1";
  const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }];
  const state = {
    root: null,
    profile: null,
    contacts: [],
    messages: {},
    blocked: [],
    pc: null,
    channel: null,
    pendingProfile: null,
    activeFriendId: "",
    connectedFriendId: "",
    messageTimes: []
  };

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

  function safeParse(value, fallback) {
    try {
      const result = JSON.parse(value || "");
      return result && typeof result === "object" ? result : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function randomId() {
    const bytes = new Uint8Array(9);
    crypto.getRandomValues(bytes);
    return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function load() {
    const savedProfile = safeParse(localStorage.getItem(PROFILE_KEY), {});
    state.profile = {
      id: /^[a-f0-9]{18}$/.test(savedProfile.id || "") ? savedProfile.id : randomId(),
      nickname: String(savedProfile.nickname || "拾光用户").trim().slice(0, 12) || "拾光用户"
    };
    const contacts = safeParse(localStorage.getItem(CONTACTS_KEY), []);
    state.contacts = Array.isArray(contacts) ? contacts.filter(item => item?.id && item.id !== state.profile.id) : [];
    state.messages = safeParse(localStorage.getItem(MESSAGES_KEY), {});
    const blocked = safeParse(localStorage.getItem(BLOCKED_KEY), []);
    state.blocked = Array.isArray(blocked) ? blocked.filter(Boolean) : [];
    save();
  }

  function save() {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(state.profile));
    localStorage.setItem(CONTACTS_KEY, JSON.stringify(state.contacts));
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(state.messages));
    localStorage.setItem(BLOCKED_KEY, JSON.stringify(state.blocked));
  }

  function encodeCode(payload) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = "";
    bytes.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function decodeCode(code) {
    const clean = String(code || "").trim().replace(/\s+/g, "");
    if (!clean || clean.length > 300000) throw new Error("连接码为空或过长");
    const base64 = clean.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - clean.length % 4) % 4);
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (payload?.v !== 1 || !["offer", "answer"].includes(payload.type) || !payload.sdp?.type || !payload.sdp?.sdp) {
      throw new Error("这不是有效的拾光好友连接码");
    }
    if (!/^[a-f0-9]{18}$/.test(payload.profile?.id || "")) throw new Error("连接码中的好友身份无效");
    if (payload.profile.id === state.profile.id) throw new Error("不能使用自己的连接码添加自己");
    if (state.blocked.includes(payload.profile.id)) throw new Error("该用户已被你屏蔽");
    return payload;
  }

  function waitIceComplete(pc, timeoutMs = 9000) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(resolve => {
      const timeout = window.setTimeout(done, timeoutMs);
      function done() {
        window.clearTimeout(timeout);
        pc.removeEventListener("icegatheringstatechange", change);
        resolve();
      }
      function change() {
        if (pc.iceGatheringState === "complete") done();
      }
      pc.addEventListener("icegatheringstatechange", change);
    });
  }

  function closePeer() {
    try { state.channel?.close?.(); } catch (_) {}
    try { state.pc?.close?.(); } catch (_) {}
    state.channel = null;
    state.pc = null;
    state.connectedFriendId = "";
    setConnectionState("未连接", "idle");
    renderComposer();
  }

  function setConnectionState(text, tone = "idle") {
    const node = $("friendConnectionState");
    if (!node) return;
    node.textContent = text;
    node.dataset.tone = tone;
  }

  function createPeer() {
    if (!window.RTCPeerConnection) throw new Error("当前内置浏览器不支持点对点聊天");
    closePeer();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    state.pc = pc;
    pc.addEventListener("connectionstatechange", () => {
      const status = pc.connectionState;
      if (status === "connected") setConnectionState("点对点连接成功", "ready");
      else if (["failed", "disconnected", "closed"].includes(status)) {
        setConnectionState(status === "failed" ? "连接失败，请重新交换连接码" : "连接已断开", "error");
        if (status !== "disconnected") state.connectedFriendId = "";
        renderComposer();
      } else setConnectionState("正在建立点对点连接…", "loading");
    });
    pc.addEventListener("datachannel", event => bindChannel(event.channel));
    return pc;
  }

  function upsertContact(profile) {
    const clean = {
      id: profile.id,
      nickname: String(profile.nickname || "好友").trim().slice(0, 12) || "好友",
      addedAt: new Date().toISOString()
    };
    const old = state.contacts.find(item => item.id === clean.id);
    if (old) Object.assign(old, clean, { addedAt: old.addedAt || clean.addedAt });
    else state.contacts.unshift(clean);
    state.activeFriendId = clean.id;
    save();
    renderContacts();
    renderChat();
    return clean;
  }

  function bindChannel(channel) {
    state.channel = channel;
    channel.addEventListener("open", () => {
      const friend = upsertContact(state.pendingProfile || { id: state.activeFriendId, nickname: "好友" });
      state.connectedFriendId = friend.id;
      setConnectionState(`已连接：${friend.nickname}`, "ready");
      renderComposer();
      channel.send(JSON.stringify({ type: "hello", profile: state.profile }));
    });
    channel.addEventListener("close", () => {
      setConnectionState("连接已断开", "error");
      state.connectedFriendId = "";
      renderComposer();
    });
    channel.addEventListener("message", event => receivePacket(event.data));
  }

  function receivePacket(raw) {
    let packet;
    try { packet = JSON.parse(String(raw || "")); } catch (_) { return; }
    if (packet.type === "hello" && packet.profile?.id) {
      if (state.blocked.includes(packet.profile.id)) return closePeer();
      state.pendingProfile = packet.profile;
      const friend = upsertContact(packet.profile);
      state.connectedFriendId = friend.id;
      setConnectionState(`已连接：${friend.nickname}`, "ready");
      return;
    }
    if (packet.type !== "message" || !state.connectedFriendId) return;
    const text = String(packet.text || "").trim().slice(0, 60000);
    if (!text || state.blocked.includes(state.connectedFriendId)) return;
    appendMessage(state.connectedFriendId, "friend", text, packet.at);
    window.PetStreak?.record?.("friend");
  }

  function appendMessage(friendId, from, text, at = "") {
    const list = Array.isArray(state.messages[friendId]) ? state.messages[friendId] : [];
    list.push({
      id: randomId(),
      from: from === "friend" ? "friend" : "me",
      text: String(text || "").slice(0, 60000),
      at: /^\d{4}-/.test(at) ? at : new Date().toISOString()
    });
    state.messages[friendId] = list;
    save();
    renderChat();
  }

  async function createInvite() {
    try {
      setConnectionState("正在生成邀请连接码…", "loading");
      const pc = createPeer();
      const channel = pc.createDataChannel("shiguang-friend-chat", { ordered: true });
      bindChannel(channel);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIceComplete(pc);
      const code = encodeCode({ v: 1, type: "offer", profile: state.profile, sdp: pc.localDescription });
      $("friendInviteOutput").value = code;
      setConnectionState("邀请码已生成，发给认识的朋友", "ready");
    } catch (error) {
      setConnectionState(error.message || "邀请码生成失败", "error");
    }
  }

  async function acceptInvite() {
    try {
      const payload = decodeCode($("friendInviteInput").value);
      if (payload.type !== "offer") throw new Error("这里需要粘贴好友发来的邀请码");
      state.pendingProfile = payload.profile;
      upsertContact(payload.profile);
      setConnectionState("正在生成确认码…", "loading");
      const pc = createPeer();
      state.pendingProfile = payload.profile;
      await pc.setRemoteDescription(payload.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitIceComplete(pc);
      $("friendAnswerOutput").value = encodeCode({ v: 1, type: "answer", profile: state.profile, sdp: pc.localDescription });
      setConnectionState("确认码已生成，请发回给邀请你的朋友", "ready");
    } catch (error) {
      setConnectionState(error.message || "邀请码无法使用", "error");
    }
  }

  async function finishInvite() {
    try {
      if (!state.pc) throw new Error("请先在这台手机上创建邀请码");
      const payload = decodeCode($("friendAnswerInput").value);
      if (payload.type !== "answer") throw new Error("这里需要粘贴朋友发回的确认码");
      state.pendingProfile = payload.profile;
      upsertContact(payload.profile);
      await state.pc.setRemoteDescription(payload.sdp);
      setConnectionState("确认码已接收，正在连接…", "loading");
    } catch (error) {
      setConnectionState(error.message || "确认码无法使用", "error");
    }
  }

  async function copyField(id, label) {
    const value = $(id)?.value || "";
    if (!value) return setConnectionState(`请先生成${label}`, "error");
    try {
      if (navigator.share) await navigator.share({ title: `拾光日记${label}`, text: value });
      else await navigator.clipboard.writeText(value);
      setConnectionState(`${label}已准备分享`, "ready");
    } catch (error) {
      if (error?.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(value);
        setConnectionState(`${label}已复制`, "ready");
      } catch (_) {
        $(id).select();
        document.execCommand("copy");
        setConnectionState(`${label}已复制`, "ready");
      }
    }
  }

  function sendMessage(event) {
    event.preventDefault();
    const input = $("friendMessageInput");
    const text = String(input.value || "").trim().slice(0, 60000);
    if (!text || !state.activeFriendId) return;
    const now = Date.now();
    state.messageTimes = state.messageTimes.filter(time => now - time < 10000);
    if (state.messageTimes.length >= 20) return setConnectionState("发送太快，请稍等一下", "error");
    if (!state.channel || state.channel.readyState !== "open" || state.connectedFriendId !== state.activeFriendId) {
      return setConnectionState("好友当前未连接，请重新交换连接码", "error");
    }
    state.messageTimes.push(now);
    const at = new Date().toISOString();
    state.channel.send(JSON.stringify({ type: "message", text, at }));
    appendMessage(state.activeFriendId, "me", text, at);
    input.value = "";
    resizeFriendComposer();
    window.PetStreak?.record?.("friend");
  }

  function renderContacts() {
    const root = $("friendContacts");
    if (!root) return;
    const term = String($("friendSearchInput")?.value || "").trim().toLowerCase();
    const contacts = state.contacts.filter(contact => !term || contact.nickname.toLowerCase().includes(term));
    if ($("friendContactCount")) $("friendContactCount").textContent = `${state.contacts.length} 位`;
    root.innerHTML = contacts.length ? contacts.map(contact => {
      const latest = Array.isArray(state.messages[contact.id]) ? state.messages[contact.id].at(-1) : null;
      const preview = latest?.text ? String(latest.text).replace(/\s+/g, " ").slice(0, 34) : "还没有聊天记录";
      const time = latest?.at ? new Date(latest.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";
      return `
        <button type="button" data-friend-id="${esc(contact.id)}" class="${contact.id === state.activeFriendId ? "is-active" : ""}">
          <span class="friend-avatar">${esc(contact.nickname.slice(0, 1))}<i class="${contact.id === state.connectedFriendId ? "is-online" : ""}"></i></span>
          <p><b>${esc(contact.nickname)}</b><small>${esc(preview)}</small></p>
          <time>${esc(time)}</time>
        </button>`;
    }).join("") : `<div class="friend-empty">${term ? "没有找到这个好友。" : "还没有好友。点击右上角“添加”，与认识的人交换连接码。"}</div>`;
  }

  function renderChat() {
    const contact = state.contacts.find(item => item.id === state.activeFriendId);
    $("friendChatTitle").textContent = contact ? contact.nickname : "选择好友";
    $("friendChatSubtitle").textContent = contact?.id === state.connectedFriendId ? "在线 · 点对点连接" : "离线 · 重新连接后可发送";
    $("friendChatAvatar").textContent = contact?.nickname?.slice(0, 1) || "友";
    $("friendDelete").hidden = !contact;
    $("friendBlock").hidden = !contact;
    const list = $("friendMessages");
    if (!list) return;
    const messages = contact && Array.isArray(state.messages[contact.id]) ? state.messages[contact.id] : [];
    list.innerHTML = messages.length ? messages.map(message => `
      <article class="${message.from === "me" ? "is-me" : "is-friend"}"><p>${esc(message.text)}</p><time>${esc(new Date(message.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }))}</time></article>
    `).join("") : `<div class="friend-empty">${contact ? "连接后可以开始聊天，记录只保存在各自手机。" : "还没有好友。点击右上角“加好友”，与认识的人交换连接码。"}</div>`;
    list.scrollTop = list.scrollHeight;
    renderContacts();
    renderComposer();
  }

  function renderComposer() {
    const ready = Boolean(state.activeFriendId && state.channel?.readyState === "open" && state.connectedFriendId === state.activeFriendId);
    const input = $("friendMessageInput");
    const button = $("friendMessageSend");
    if (input) {
      input.disabled = !ready;
      input.placeholder = ready ? "输入消息…" : "好友连接后才能发送";
    }
    if (button) button.disabled = !ready;
  }

  async function deleteOrBlock(block) {
    const contact = state.contacts.find(item => item.id === state.activeFriendId);
    if (!contact) return;
    const message = block ? `屏蔽并删除“${contact.nickname}”？之后该用户的连接码将无法使用。` : `删除好友“${contact.nickname}”及本机聊天记录？`;
    const confirmed = window.AppDialog?.confirm
      ? await window.AppDialog.confirm(message, { title: block ? "屏蔽好友" : "删除好友", confirmText: block ? "屏蔽并删除" : "删除" })
      : window.confirm(message);
    if (!confirmed) return;
    if (block && !state.blocked.includes(contact.id)) state.blocked.push(contact.id);
    state.contacts = state.contacts.filter(item => item.id !== contact.id);
    delete state.messages[contact.id];
    if (state.connectedFriendId === contact.id) closePeer();
    state.activeFriendId = state.contacts[0]?.id || "";
    save();
    renderChat();
  }

  function saveProfile() {
    const nickname = String($("friendMyNickname").value || "").trim().slice(0, 12);
    if (!nickname) return setConnectionState("请填写昵称", "error");
    state.profile.nickname = nickname;
    save();
    setConnectionState("昵称已保存在本机", "ready");
  }

  function createUI() {
    if (state.root) return;
    const root = document.createElement("section");
    root.id = "friendConnectRoot";
    root.className = "friend-connect-root";
    root.hidden = true;
    root.innerHTML = `
      <div class="friend-connect-shell">
        <header><button type="button" data-friend-close aria-label="返回">‹</button><div><strong id="friendScreenTitle">消息</strong><span id="friendConnectionState">好友消息保存在本机</span></div><button type="button" id="friendAddToggle">＋ 添加</button></header>
        <section class="friend-main">
          <aside aria-label="好友列表">
            <label class="friend-search"><span>搜索</span><input id="friendSearchInput" type="search" placeholder="搜索好友"></label>
            <div class="friend-list-heading"><strong>好友消息</strong><span id="friendContactCount"></span></div>
            <div id="friendContacts"></div>
          </aside>
          <main>
            <div class="friend-chat-head">
              <button id="friendChatBack" type="button" aria-label="返回好友列表">‹</button>
              <span class="friend-chat-avatar" id="friendChatAvatar">友</span>
              <div><strong id="friendChatTitle">选择好友</strong><small id="friendChatSubtitle">选择好友后开始聊天</small></div>
              <details class="friend-chat-menu"><summary>•••</summary><section><button id="friendDelete" type="button">删除好友</button><button id="friendBlock" type="button">屏蔽好友</button></section></details>
            </div>
            <div id="friendMessages" class="friend-messages"></div>
            <form id="friendComposer"><textarea id="friendMessageInput" rows="1" maxlength="60000" placeholder="好友连接后才能发送"></textarea><button id="friendMessageSend" type="submit">发送</button></form>
          </main>
        </section>
        <section class="friend-pair-panel" id="friendPairPanel" hidden>
          <header><strong>添加认识的好友</strong><button type="button" id="friendPairClose">×</button></header>
          <section class="friend-safety-note"><b>只和认识的人连接</b><span>点对点连接需要双方同时在线。不要公开连接码，也不要接受陌生人的连接码。</span></section>
          <section class="friend-profile-row"><label>我的昵称<input id="friendMyNickname" maxlength="12"></label><button id="friendSaveProfile" type="button">保存昵称</button></section>
          <details open><summary>我来创建邀请</summary><button id="friendCreateInvite" type="button">生成邀请码</button><textarea id="friendInviteOutput" readonly placeholder="生成后的邀请码会显示在这里"></textarea><button data-copy-field="friendInviteOutput" data-copy-label="邀请码" type="button">分享或复制邀请码</button><label>朋友发回的确认码<textarea id="friendAnswerInput" placeholder="粘贴确认码"></textarea></label><button id="friendFinishInvite" type="button">完成连接</button></details>
          <details><summary>我收到朋友的邀请</summary><label>朋友发来的邀请码<textarea id="friendInviteInput" placeholder="粘贴邀请码"></textarea></label><button id="friendAcceptInvite" type="button">接受并生成确认码</button><textarea id="friendAnswerOutput" readonly placeholder="确认码会显示在这里"></textarea><button data-copy-field="friendAnswerOutput" data-copy-label="确认码" type="button">分享或复制确认码</button></details>
        </section>
      </div>`;
    document.body.appendChild(root);
    state.root = root;
    root.querySelector("[data-friend-close]").addEventListener("click", handleBack);
    $("friendChatBack").addEventListener("click", showContactList);
    $("friendAddToggle").addEventListener("click", () => {
      $("friendPairPanel").hidden = false;
      $("friendMyNickname").value = state.profile.nickname;
    });
    $("friendPairClose").addEventListener("click", () => { $("friendPairPanel").hidden = true; });
    $("friendSaveProfile").addEventListener("click", saveProfile);
    $("friendCreateInvite").addEventListener("click", createInvite);
    $("friendAcceptInvite").addEventListener("click", acceptInvite);
    $("friendFinishInvite").addEventListener("click", finishInvite);
    $("friendComposer").addEventListener("submit", sendMessage);
    $("friendDelete").addEventListener("click", () => deleteOrBlock(false));
    $("friendBlock").addEventListener("click", () => deleteOrBlock(true));
    $("friendSearchInput").addEventListener("input", renderContacts);
    $("friendMessageInput").addEventListener("input", resizeFriendComposer);
    root.addEventListener("click", event => {
      const contact = event.target.closest("[data-friend-id]");
      if (contact) {
        state.activeFriendId = contact.dataset.friendId;
        state.root.classList.add("is-chatting");
        renderChat();
      }
      const copy = event.target.closest("[data-copy-field]");
      if (copy) copyField(copy.dataset.copyField, copy.dataset.copyLabel);
    });
  }

  function open() {
    if (!state.profile) load();
    createUI();
    state.root.hidden = false;
    document.body.classList.add("friend-connect-open");
    state.root.classList.remove("is-chatting");
    state.activeFriendId ||= state.contacts[0]?.id || "";
    renderChat();
  }

  function close() {
    if (!state.root) return;
    state.root.hidden = true;
    state.root.classList.remove("is-chatting");
    $("friendPairPanel").hidden = true;
    document.body.classList.remove("friend-connect-open");
  }

  function init() {
    load();
    createUI();
    return state.profile;
  }

  function showContactList() {
    state.root?.classList.remove("is-chatting");
    $("friendScreenTitle").textContent = "消息";
    renderContacts();
  }

  function handleBack() {
    if (state.root?.classList.contains("is-chatting")) return showContactList();
    close();
  }

  function resizeFriendComposer() {
    const input = $("friendMessageInput");
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.max(42, Math.min(120, input.scrollHeight))}px`;
  }

  window.addEventListener("pagehide", closePeer);

  window.FriendConnect = Object.freeze({
    init,
    open,
    back: handleBack,
    close,
    isOpen: () => Boolean(state.root && !state.root.hidden),
    getProfile: () => ({ ...state.profile }),
    getContacts: () => state.contacts.map(item => ({ ...item })),
    disconnect: closePeer
  });
})();
