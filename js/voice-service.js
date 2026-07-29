(function () {
  "use strict";
  if (window.ShiguangVoiceService) return;

  const KEY = "shiguang-pet-voice-settings-v1";
  const MIC_DENIED_KEY = "shiguang-mic-denied-session-v1";
  const DEFAULTS = Object.freeze({ profile: "gentle", autoRead: false, rate: 0.92, volume: 0.95, pitch: 1.08, voiceURI: "", language: "zh-CN" });
  const state = { settings: { ...DEFAULTS }, recognition: null, listening: false, speaking: false, activeAudio: [], initialized: false };
  function safeParse(value, fallback) { try { return JSON.parse(value); } catch (_) { return fallback; } }
  function load() {
    state.settings = { ...DEFAULTS, ...(safeParse(localStorage.getItem(KEY), {}) || {}) };
    state.settings.rate = Math.max(.5, Math.min(2, Number(state.settings.rate) || 1));
    state.settings.volume = Math.max(0, Math.min(1, Number(state.settings.volume) || .9));
    state.settings.pitch = Math.max(.5, Math.min(2, Number(state.settings.pitch) || 1));
    state.settings.profile = ["gentle", "cool", "custom"].includes(state.settings.profile) ? state.settings.profile : "gentle";
    return { ...state.settings };
  }
  function save(next = {}) {
    state.settings = { ...state.settings, ...next };
    try { localStorage.setItem(KEY, JSON.stringify(state.settings)); }
    catch (_) { window.DiaryAppBridge?.notify?.("语音设置保存失败"); }
    window.dispatchEvent(new CustomEvent("shiguang:voice-settings", { detail: { ...state.settings } }));
    return { ...state.settings };
  }
  function emit(status, detail = {}) { window.dispatchEvent(new CustomEvent("shiguang:voice-state", { detail: { status, ...detail } })); }
  function getRecognitionClass() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  function canRecognize() { return Boolean(getRecognitionClass()); }
  function canSpeak() { return Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance); }

  function startRecognition(options = {}) {
    if (!canRecognize()) throw new Error("当前浏览器不支持语音转文字，可继续使用文字输入");
    if (sessionStorage.getItem(MIC_DENIED_KEY) === "1") throw new Error("本次使用中麦克风权限已被拒绝，可在系统权限中允许后重新打开应用");
    stopRecognition();
    const Recognition = getRecognitionClass();
    const recognition = new Recognition();
    state.recognition = recognition;
    recognition.lang = options.language || state.settings.language || "zh-CN";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => { state.listening = true; emit("listening"); options.onStart?.(); };
    recognition.onresult = event => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalText += text;
        else interim += text;
      }
      options.onInterim?.(interim);
      if (finalText) options.onFinal?.(finalText.trim());
      emit("listening", { interim, finalText });
    };
    recognition.onerror = event => {
      const map = { "not-allowed": "麦克风权限被拒绝", "service-not-allowed": "系统禁止语音识别", "no-speech": "没有识别到语音", "audio-capture": "没有检测到可用麦克风", network: "语音识别网络不可用" };
      const message = map[event.error] || `语音识别失败：${event.error || "未知错误"}`;
      if (["not-allowed", "service-not-allowed"].includes(event.error)) sessionStorage.setItem(MIC_DENIED_KEY, "1");
      state.listening = false;
      options.onError?.(new Error(message));
      emit("error", { message });
    };
    recognition.onend = () => {
      state.listening = false;
      if (state.recognition === recognition) state.recognition = null;
      options.onEnd?.();
      emit("idle");
    };
    recognition.start();
    return recognition;
  }
  function stopRecognition() {
    const recognition = state.recognition;
    state.recognition = null;
    state.listening = false;
    try { recognition?.stop?.(); } catch (_) {}
    emit("idle");
  }
  function cancelRecognition() {
    const recognition = state.recognition;
    state.recognition = null;
    state.listening = false;
    try { recognition?.abort?.(); } catch (_) {}
    emit("idle");
  }

  function duckBackground() {
    state.activeAudio = [];
    document.querySelectorAll("audio").forEach(audio => {
      if (audio.paused || audio.muted) return;
      state.activeAudio.push({ audio, volume: audio.volume });
      audio.volume = Math.max(0, Math.min(1, audio.volume * .38));
    });
  }
  function restoreBackground() {
    state.activeAudio.forEach(({ audio, volume }) => { try { audio.volume = volume; } catch (_) {} });
    state.activeAudio = [];
  }
  function findVoice(uri = state.settings.voiceURI) {
    const voices = speechSynthesis.getVoices();
    return voices.find(voice => voice.voiceURI === uri) || voices.find(voice => /^zh/i.test(voice.lang)) || voices[0] || null;
  }
  function speak(text, options = {}) {
    if (!canSpeak()) throw new Error("当前浏览器不支持语音朗读");
    const clean = String(text || "").trim();
    if (!clean) return null;
    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = options.language || state.settings.language || "zh-CN";
    utterance.rate = Number(options.rate ?? state.settings.rate);
    utterance.volume = Number(options.volume ?? state.settings.volume);
    utterance.pitch = Number(options.pitch ?? state.settings.pitch);
    const voice = findVoice(options.voiceURI);
    if (voice) utterance.voice = voice;
    utterance.onstart = () => {
      state.speaking = true;
      duckBackground();
      window.PetManager?.playAction?.("wave", { silent: true });
      emit("speaking", { text: clean });
      options.onStart?.();
    };
    const finish = () => {
      state.speaking = false;
      restoreBackground();
      window.PetManager?.playAction?.("idle", { silent: true });
      emit("idle");
      options.onEnd?.();
    };
    utterance.onend = finish;
    utterance.onerror = event => { finish(); options.onError?.(new Error(event.error || "朗读失败")); };
    speechSynthesis.speak(utterance);
    return utterance;
  }
  function stopSpeaking() {
    if (canSpeak()) speechSynthesis.cancel();
    if (state.speaking) {
      state.speaking = false;
      restoreBackground();
      window.PetManager?.playAction?.("idle", { silent: true });
      emit("idle");
    }
  }
  function getVoices() {
    if (!canSpeak()) return [];
    return speechSynthesis.getVoices().map(voice => ({ name: voice.name, lang: voice.lang, voiceURI: voice.voiceURI, localService: voice.localService }));
  }
  function init() {
    if (state.initialized) return;
    state.initialized = true;
    load();
    window.addEventListener("pagehide", () => { cancelRecognition(); stopSpeaking(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelRecognition(); stopSpeaking(); } });
  }

  window.ShiguangVoiceService = Object.freeze({ init, load, save, getSettings: () => ({ ...state.settings }), canRecognize, canSpeak, getVoices, startRecognition, stopRecognition, cancelRecognition, speak, stopSpeaking, isListening: () => state.listening, isSpeaking: () => state.speaking });
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
