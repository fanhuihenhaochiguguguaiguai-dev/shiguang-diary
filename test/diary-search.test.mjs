import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const window = {};
vm.runInNewContext(await readFile(new URL("../js/diary-search.js", import.meta.url), "utf8"), { window });
const search = window.DiarySearch;
const notes = [
  { id: "a", date: "2026-11-03", title: "ＡＢＣ 散步", content: "傍晚在江边", notebook: "旅行", isPinned: true },
  { id: "b", date: "2026-12-02", title: "散步", content: "江边回来", notebook: "生活日记", images: ["photo"] },
  { id: "c", date: "2026-12-03", title: "晨读", content: "读了两页", notebook: "阅读", updatedAt: "2026-12-04", isFavorite: true },
];
const ids = result => Array.from(result.rows, row => row.id);

test("multi-term search matches separate fields and normalizes fullwidth text", () => {
  assert.deepEqual(ids(search.run(notes, { query: "abc 江边" })), ["a"]);
  assert.deepEqual(ids(search.run(notes, { query: "  散步　江边  " })), ["a","b"]);
  assert.deepEqual(ids(search.run(notes, { query: "散步 没有的词" })), []);
});

test("diary book, dates, favorites and photos can be combined", () => {
  assert.deepEqual(ids(search.run(notes, { notebook:"生活日记", from:"2026-12-01", to:"2026-12-02", filter:"images" })), ["b"]);
  assert.deepEqual(ids(search.run(notes, { scope:"favorite", month:"2026-12" })), ["c"]);
  assert.deepEqual(Array.from(search.optionValues(notes).months), ["2026-12","2026-11"]);
});

test("sort order and context snippets use matching records", () => {
  assert.deepEqual(ids(search.run(notes, { sort:"oldest" })), ["a","b","c"]);
  assert.deepEqual(ids(search.run(notes, { filter:"recent" })), ["c","b","a"]);
  const text = "早晨，".repeat(60) + "遇见了熟悉的人" + "然后，".repeat(33);
  const snippet = search.snippet(text, ["熟悉"]);
  assert(snippet.startsWith("…"));
  assert(snippet.includes("熟悉"));
  assert(snippet.endsWith("…"));
  assert(snippet.length <= 112);
});
