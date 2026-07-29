(function () {
  "use strict";

  const LEGACY_DIARY_KEY = "shiguang-no-login-v1";
  const RECOVERY_KEY = "shiguang-recovery-snapshot-v1";
  const DB_NAME = "shiguang-diary-data-v2";
  const DB_VERSION = 2;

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

  async function writeStores(values) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const stores = Object.keys(values);
      const tx = db.transaction(stores, "readwrite");
      stores.forEach(store => {
        Object.entries(values[store]).forEach(([key, value]) => tx.objectStore(store).put(value, key));
      });
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("IndexedDB事务已中止")); };
    });
  }

  function parseLegacy() {
    try {
      const value = JSON.parse(localStorage.getItem(LEGACY_DIARY_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function splitVersions(diaries) {
    const versions = {};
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
      try {
        const migrated = await readStore("meta", "migrationComplete");
        if (migrated) {
          const rows = await readStore("diaries", "all");
          const versions = await readStore("versions", "all");
          if (Array.isArray(rows)) return joinVersions(rows, versions || {});
        }
      } catch (error) {
        console.warn("读取IndexedDB失败，回退旧数据：", error);
      }
      return parseLegacy();
    },

    writeDiaries(diaries) {
      const safe = Array.isArray(diaries) ? diaries : [];
      const next = JSON.stringify(safe);
      const previous = localStorage.getItem(LEGACY_DIARY_KEY);
      if (previous && previous !== next) localStorage.setItem(RECOVERY_KEY, previous);
      localStorage.setItem(LEGACY_DIARY_KEY, next);
      const { rows, versions } = splitVersions(safe);
      writeStores({
        diaries: { all: rows },
        versions: { all: versions },
        recovery: { latest: previous || "[]" },
        meta: { migrationComplete: true, updatedAt: new Date().toISOString() }
      }).catch(error => console.warn("IndexedDB主数据写入失败，已保留兼容副本：", error));
    },

    writeTrash(trash) {
      writeStores({ trash: { all: Array.isArray(trash) ? trash : [] } })
        .catch(error => console.warn("回收站写入IndexedDB失败：", error));
    },

    async readTrash(fallback = []) {
      try {
        const value = await readStore("trash", "all");
        return Array.isArray(value) ? value : fallback;
      } catch {
        return fallback;
      }
    },

    writeSettings(settings) {
      writeStores({ settings: { all: settings || {} } })
        .catch(error => console.warn("设置写入IndexedDB失败：", error));
    },

    async migrate() {
      const legacy = parseLegacy();
      try {
        const migrated = await readStore("meta", "migrationComplete");
        if (!migrated) this.writeDiaries(legacy);
        return { migrated: !migrated, count: legacy.length };
      } catch (error) {
        console.warn("数据迁移未完成，继续使用兼容存储：", error);
        return { migrated: false, count: legacy.length, error: String(error) };
      }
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
