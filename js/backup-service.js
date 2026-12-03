(function () {
  "use strict";

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { dosDate, dosTime };
  }

  function concat(parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  }

  function viewBytes(length, writer) {
    const bytes = new Uint8Array(length);
    const view = new DataView(bytes.buffer);
    writer(view);
    return bytes;
  }

  async function normalizeBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
    return encoder.encode(String(value));
  }

  async function createZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const stamp = dosDateTime();

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const data = await normalizeBytes(entry.data);
      const crc = crc32(data);
      const local = viewBytes(30, view => {
        view.setUint32(0, 0x04034b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 0x0800, true);
        view.setUint16(8, 0, true);
        view.setUint16(10, stamp.dosTime, true);
        view.setUint16(12, stamp.dosDate, true);
        view.setUint32(14, crc, true);
        view.setUint32(18, data.length, true);
        view.setUint32(22, data.length, true);
        view.setUint16(26, nameBytes.length, true);
        view.setUint16(28, 0, true);
      });
      localParts.push(local, nameBytes, data);

      const central = viewBytes(46, view => {
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, 0x0800, true);
        view.setUint16(10, 0, true);
        view.setUint16(12, stamp.dosTime, true);
        view.setUint16(14, stamp.dosDate, true);
        view.setUint32(16, crc, true);
        view.setUint32(20, data.length, true);
        view.setUint32(24, data.length, true);
        view.setUint16(28, nameBytes.length, true);
        view.setUint16(30, 0, true);
        view.setUint16(32, 0, true);
        view.setUint16(34, 0, true);
        view.setUint16(36, 0, true);
        view.setUint32(38, 0, true);
        view.setUint32(42, offset, true);
      });
      centralParts.push(central, nameBytes);
      offset += local.length + nameBytes.length + data.length;
    }

    const centralBytes = concat(centralParts);
    const end = viewBytes(22, view => {
      view.setUint32(0, 0x06054b50, true);
      view.setUint16(4, 0, true);
      view.setUint16(6, 0, true);
      view.setUint16(8, entries.length, true);
      view.setUint16(10, entries.length, true);
      view.setUint32(12, centralBytes.length, true);
      view.setUint32(16, offset, true);
      view.setUint16(20, 0, true);
    });
    return new Blob([...localParts, centralBytes, end], { type: "application/zip" });
  }

  function findEocd(bytes) {
    const min = Math.max(0, bytes.length - 65557);
    for (let offset = bytes.length - 22; offset >= min; offset -= 1) {
      const candidate = new DataView(bytes.buffer, bytes.byteOffset + offset, 22);
      if (candidate.getUint32(0, true) === 0x06054b50 &&
          offset + 22 + candidate.getUint16(20, true) === bytes.length) return offset;
    }
    return -1;
  }

  function readZip(bytes) {
    const eocdOffset = findEocd(bytes);
    if (eocdOffset < 0) throw new Error("不是有效的ZIP备份");
    const eocd = new DataView(bytes.buffer, bytes.byteOffset + eocdOffset, 22);
    const count = eocd.getUint16(10, true);
    let pointer = eocd.getUint32(16, true);
    const directoryStart = pointer;
    const directoryEnd = pointer + eocd.getUint32(12, true);
    if (directoryEnd !== eocdOffset || eocd.getUint16(4, true) !== 0 ||
        eocd.getUint16(6, true) !== 0 || eocd.getUint16(8, true) !== count) {
      throw new Error("ZIP目录损坏");
    }
    const files = new Map();

    for (let index = 0; index < count; index += 1) {
      if (pointer + 46 > directoryEnd) throw new Error("ZIP目录损坏");
      const central = new DataView(bytes.buffer, bytes.byteOffset + pointer, 46);
      if (central.getUint32(0, true) !== 0x02014b50) throw new Error("ZIP目录损坏");
      const method = central.getUint16(10, true);
      if (method !== 0) throw new Error("该备份使用了当前版本不支持的压缩方式");
      const compressedSize = central.getUint32(20, true);
      const nameLength = central.getUint16(28, true);
      const extraLength = central.getUint16(30, true);
      const commentLength = central.getUint16(32, true);
      const localOffset = central.getUint32(42, true);
      const nextPointer = pointer + 46 + nameLength + extraLength + commentLength;
      if (nextPointer > directoryEnd || localOffset + 30 > directoryStart ||
          central.getUint32(24, true) !== compressedSize) throw new Error("ZIP目录损坏");
      const name = decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength));
      const local = new DataView(bytes.buffer, bytes.byteOffset + localOffset, 30);
      if (local.getUint32(0, true) !== 0x04034b50) throw new Error("ZIP文件头损坏");
      const localNameLength = local.getUint16(26, true);
      const localExtraLength = local.getUint16(28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength));
      if (dataEnd > directoryStart || local.getUint16(8, true) !== method ||
          localName !== name || files.has(name)) throw new Error("ZIP文件头损坏");
      const entry = bytes.subarray(dataStart, dataEnd);
      if (crc32(entry) !== central.getUint32(16, true)) throw new Error("ZIP文件校验失败，备份可能已损坏");
      files.set(name, entry);
      pointer = nextPointer;
    }
    if (pointer !== directoryEnd) throw new Error("ZIP目录损坏");
    return files;
  }

  function jsonEntry(name, value) {
    return { name, data: JSON.stringify(value, null, 2) };
  }

  function extensionFor(type) {
    const map = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/avif": "avif"
    };
    return map[type] || "bin";
  }

  function parseJson(files, name, fallback) {
    const bytes = files.get(name);
    if (!bytes) return fallback;
    return JSON.parse(decoder.decode(bytes));
  }

  function diaryRows(value) {
    if (!Array.isArray(value) || value.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
      throw new Error("备份中的日记列表格式不正确");
    }
    return value;
  }

  function records(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("备份数据格式不正确");
    return value;
  }

  function diaryImageIds(diaries) {
    const ids = diaries.flatMap(item => [
      ...(item.images || []),
      ...(item.versions || []).flatMap(version => version.images || [])
    ]);
    return [...new Set(ids)].filter(id => typeof id === "string" && id && !/^data:image\//i.test(id));
  }

  const BackupService = {
    diaryImageIds,
    async createPackage({ diaries = [], trash = [], settings = {}, getAsset }) {
      const versions = Object.create(null);
      const rows = diaries.map(item => {
        versions[item.id] = Array.isArray(item.versions) ? item.versions : [];
        const copy = { ...item };
        delete copy.versions;
        return copy;
      });
      const imageIds = [...new Set([
        ...diaryImageIds([...diaries, ...trash]),
        "custom-avatar",
        "profile-avatar",
        "profile-cover",
        "custom-background-home",
        "custom-background-reader",
        "custom-background-editor",
        "custom-background-original-home",
        "custom-background-original-reader",
        "custom-background-original-editor"
      ])];
      const imageManifest = Object.create(null);
      const imageEntries = [];
      for (const id of imageIds) {
        const blob = await getAsset(id).catch(() => null);
        if (!blob) continue;
        const entryName = `images/${encodeURIComponent(id)}.${extensionFor(blob.type)}`;
        imageManifest[id] = { entry: entryName, type: blob.type || "application/octet-stream" };
        imageEntries.push({ name: entryName, data: blob });
      }
      const manifest = {
        app: "拾光日记",
        format: "shiguang-zip-backup-v1",
        version: 1,
        exportedAt: new Date().toISOString(),
        diaryCount: diaries.length,
        trashCount: trash.length,
        imageCount: imageEntries.length,
        imageManifest
      };
      return createZip([
        jsonEntry("manifest.json", manifest),
        jsonEntry("diaries.json", rows),
        jsonEntry("versions.json", versions),
        jsonEntry("settings.json", settings),
        jsonEntry("trash.json", trash),
        ...imageEntries
      ]);
    },

    async readPackage(file) {
      if (!file) throw new Error("未选择备份文件");
      if (/\.json$/i.test(file.name) || file.type.includes("json")) {
        const parsed = JSON.parse(await file.text());
        const root = Array.isArray(parsed) ? { diaries: parsed } : records(parsed);
        const single = root.format === "shiguang-single-diary-v1";
        const diaries = diaryRows(single ? [root.diary] : root.diaries);
        const assets = records(root.assets ?? {});
        if (Object.values(assets).some(value => typeof value !== "string" || !/^data:image\//i.test(value))) {
          throw new Error("备份中的图片格式不正确");
        }
        return {
          legacy: true,
          single,
          manifest: { format: single ? root.format : "legacy-json", diaryCount: diaries.length },
          diaries,
          trash: single ? [] : diaryRows(root.trash ?? []),
          settings: single ? {} : records(root.settings ?? {}),
          imageBlobs: new Map(Object.entries(assets))
        };
      }
      const files = readZip(new Uint8Array(await file.arrayBuffer()));
      const manifest = parseJson(files, "manifest.json", null);
      if (!manifest || manifest.format !== "shiguang-zip-backup-v1") throw new Error("不是拾光日记ZIP备份");
      const diaries = diaryRows(parseJson(files, "diaries.json", null));
      if (Number.isInteger(manifest.diaryCount) && manifest.diaryCount !== diaries.length) throw new Error("ZIP日记数量与清单不一致");
      const versions = records(parseJson(files, "versions.json", {}));
      diaries.forEach(item => { item.versions = Array.isArray(versions[item.id]) ? versions[item.id] : []; });
      const imageBlobs = new Map();
      Object.entries(records(manifest.imageManifest ?? {})).forEach(([id, info]) => {
        const bytes = files.get(info?.entry);
        if (!bytes) throw new Error("ZIP缺少清单中的图片");
        imageBlobs.set(id, new Blob([bytes], { type: info.type || "application/octet-stream" }));
      });
      return {
        legacy: false,
        manifest,
        diaries,
        trash: diaryRows(parseJson(files, "trash.json", [])),
        settings: records(parseJson(files, "settings.json", {})),
        imageBlobs
      };
    }
  };

  window.BackupService = BackupService;
})();
