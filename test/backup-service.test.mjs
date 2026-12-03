import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const window = {};
vm.runInNewContext(await readFile(new URL("../js/backup-service.js", import.meta.url), "utf8"), {
  window, Blob, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, DataView
});
const backup = window.BackupService;
const diary = { id: "entry-1", title: "午后", images: ["cover"], versions: [{ content: "旧正文", images: ["old-image"] }] };

function jsonFile(value) {
  return new Blob([JSON.stringify(value)], { type: "application/json" });
}

test("accepts old and new single-diary exports, including their images", async () => {
  const oldFile = { format: "shiguang-single-diary-v1", diary };
  const oldResult = await backup.readPackage(jsonFile(oldFile));
  assert.equal(oldResult.single, true);
  assert.equal(oldResult.diaries[0].title, "午后");
  const image = "data:image/png;base64,AQID";
  const result = await backup.readPackage(jsonFile({ ...oldFile, assets: { "old-image": image } }));
  assert.equal(result.manifest.diaryCount, 1);
  assert.equal(result.imageBlobs.get("old-image"), image);
});

test("recognizes the supported legacy JSON formats and rejects incomplete backups", async () => {
  assert.equal((await backup.readPackage(jsonFile([diary]))).diaries.length, 1);
  assert.equal((await backup.readPackage(jsonFile({ diaries: [diary], trash: [] }))).diaries.length, 1);
  await assert.rejects(backup.readPackage(jsonFile({ format: "shiguang-single-diary-v1" })), /日记列表/);
  await assert.rejects(backup.readPackage(jsonFile({ settings: {} })), /日记列表/);
  await assert.rejects(backup.readPackage(jsonFile({ diaries: [diary], assets: { cover: "" } })), /图片格式/);
});

test("ZIP round trip restores current, historical and trash images", async () => {
  const trash = [{ id: "trashed", images: [], versions: [{ images: ["trash-version"] }] }];
  const images = new Map([
    ["cover", new Blob(["current"], { type: "image/png" })],
    ["old-image", new Blob(["historical"], { type: "image/png" })],
    ["trash-version", new Blob(["trash history"], { type: "image/webp" })]
  ]);
  const file = await backup.createPackage({ diaries: [diary], trash, getAsset: async id => images.get(id) });
  const result = await backup.readPackage(file);
  assert.equal(result.diaries[0].versions[0].content, "旧正文");
  assert.equal(result.trash[0].id, "trashed");
  assert.equal(result.imageBlobs.size, 3);
  assert.equal(await result.imageBlobs.get("old-image").text(), "historical");
  assert.equal(await result.imageBlobs.get("trash-version").text(), "trash history");
  assert.equal(result.imageBlobs.get("trash-version").type, "image/webp");
});

test("a corrupted ZIP fails validation before import", async () => {
  const file = await backup.createPackage({ diaries: [diary], getAsset: async () => null });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const firstNameLength = new DataView(bytes.buffer).getUint16(26, true);
  bytes[30 + firstNameLength] ^= 1;
  await assert.rejects(backup.readPackage(new Blob([bytes])), /校验失败/);
});
