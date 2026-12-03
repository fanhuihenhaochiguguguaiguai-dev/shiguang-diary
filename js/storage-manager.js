(function () {
  "use strict";

  const LEGACY_DIARY_KEY = "shiguang-no-login-v1";
  const RECOVERY_KEY = "shiguang-recovery-snapshot-v1";
  const TRASH_KEY = "shiguang-trash-v1";
  const DB_NAME = "shiguang-diary-data-v2";
  const DB_VERSION = 2;
  let writes = Promise.resolve();
  let latestDiaries = null;

  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        ["diaries", "versions", "trash", "settings", "recovery", "meta"].forEach(store => {
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
        });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function requestValue(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function readStore(store, key) {
    const db = await openDB();
    try {
      const tx = db.transaction(store, "readonly");
      return await requestValue(tx.objectStore(store).get(key));
    } finally {
      db.close();
    }
  }

  async function readDiaryStores() {
    const db = await openDB();
    try {
      const tx = db.transaction(["diaries", "versions"], "readonly");
      const [rows, versions] = await Promise.all([
        requestValue(tx.objectStore("diaries").get("all")),
        requestValue(tx.objectStore("versions").get("all"))
      ]);
      return Array.isArray(rows) ? joinVersions(rows, versions || {}) : [];
    } finally {
      db.close();
    }
  }

  async function writeStores(values) {
    const db = await openDB();
    try {
      return await new Promise((resolve, reject) => {
        const stores = Object.keys(values);
        const tx = db.transaction(stores, "readwrite");
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => reject(tx.error || new Error("IndexedDB事务已中止"));
        try {
          for (const store of stores) {
            const bucket = tx.objectStore(store);
            for (const [key, value] of Object.entries(values[store])) bucket.put(value, key);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally {
      db.close();
    }
  }

  function enqueueWrite(values, onError) {
    writes = writes.then(() => writeStores(values)).catch(error => {
      onError?.(error);
      console.warn("IndexedDB副本写入失败：", error);
    });
  }

  function parseRows(raw) {
    try {
      const value = JSON.parse(raw);
      return Array.isArray(value) && value.every(row => row && typeof row === "object" && !Array.isArray(row)) ? value : null;
    } catch {
      return null;
    }
  }

  function localRows(key) {
    try { return parseRows(localStorage.getItem(key)); }
    catch { return null; }
  }

  function splitVersions(diaries) {
    const versions = Object.create(null);
    const rows = (Array.isArray(diaries) ? diaries : []).map(diary => {
      versions[diary.id] = Array.isArray(diary.versions) ? diary.versions : [];
      const row = { ...diary };
      delete row.versions;
      return row;
    });
    return { rows, versions };
  }

  function joinVersions(rows, versions) {
    return (Array.isArray(rows) ? rows : []).map(row => ({ ...row, versions: versions?.[row.id] || [] }));
  }

  const StorageManager = {
    diaryKey: LEGACY_DIARY_KEY,
    recoveryKey: RECOVERY_KEY,

    async readDiaries() {
      // Every acknowledged save writes this copy synchronously before the IndexedDB mirror.
      const current = localRows(LEGACY_DIARY_KEY);
      if (current) return current;
      try {
        return await readDiaryStores();
      } catch (error) {
        console.warn("读取IndexedDB副本失败：", error);
        return [];
      }
    },

    writeDiaries(diaries) {
      const safe = Array.isArray(diaries) ? diaries : [];
      const next = JSON.stringify(safe);
      const previous = localStorage.getItem(LEGACY_DIARY_KEY);
      if (previous !== next) {
        if (parseRows(previous)) {
          try { localStorage.setItem(RECOVERY_KEY, previous); }
          catch (error) { console.warn("本地快照空间不足，继续保存当前内容：", error); }
        }
        localStorage.setItem(LEGACY_DIARY_KEY, next);
      }
      if (latestDiaries === next) return;
      latestDiaries = next;
      const { rows, versions } = splitVersions(JSON.parse(next));
      enqueueWrite({
        diaries: { all: rows },
        versions: { all: versions },
        ...(previous !== next && parseRows(previous) ? { recovery: { latest: previous } } : {}),
        meta: { migrationComplete: true, updatedAt: new Date().toISOString() }
      }, () => { if (latestDiaries === next) latestDiaries = null; });
    },

    writeTrash(trash) {
      enqueueWrite({ trash: { all: JSON.parse(JSON.stringify(Array.isArray(trash) ? trash : [])) } });
    },

    async readTrash(fallback = []) {
      const current = localRows(TRASH_KEY);
      if (current) return current;
      try {
        const value = await readStore("trash", "all");
        return Array.isArray(value) ? value : fallback;
      } catch {
        return fallback;
      }
    },

    writeSettings(settings) {
      enqueueWrite({ settings: { all: JSON.parse(JSON.stringify(settings || {})) } });
    },

    async diagnostics() {
      try {
        const migrated = Boolean(await readStore("meta", "migrationComplete"));
        const updatedAt = await readStore("meta", "updatedAt");
        return { indexedDBPrimary: migrated, updatedAt: updatedAt || null };
      } catch {
        return { indexedDBPrimary: false, updatedAt: null };
      }
    }
  };

  window.StorageManager = StorageManager;
})();
