import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../js/storage-manager.js", import.meta.url), "utf8");
const primary = "shiguang-no-login-v1";
const trashKey = "shiguang-trash-v1";

function fixture(values, indexedDB) {
  const window = {};
  const data = new Map(values);
  const console = { warn() {} };
  const localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key,value) => data.set(key,value),
  };
  vm.runInNewContext(source, { window,indexedDB,localStorage,console });
  return { api:window.StorageManager,data };
}

test("a freshly saved local diary is preferred over an unsynced or unavailable IndexedDB copy", async () => {
  const { api,data } = fixture([[primary, JSON.stringify([{id:"old"}])]], {open() { throw Error("offline mirror"); }});
  api.writeDiaries([{id:"fresh",versions:[{title:"original"}]}]);
  assert.equal((await api.readDiaries())[0].id,"fresh");
  assert.equal(JSON.parse(data.get("shiguang-recovery-snapshot-v1"))[0].id,"old");
  assert.equal((await api.readDiaries())[0].versions[0].title,"original");
});

test("a missing or invalid local copy falls back to a consistent IndexedDB snapshot", async () => {
  const txs = [];
  const indexedDB = { open() {
    const request = {};
    queueMicrotask(() => {
      request.result = {
        transaction(stores) {
          txs.push(Array.from(stores));
          return { objectStore(name) { return { get() {
            const record = {};
            queueMicrotask(() => {
              record.result = name === "diaries" ? [{id:"restored"}] : {restored:[{title:"before"}]};
              record.onsuccess();
            });
            return record;
          }}; }};
        },
        close() {},
      };
      request.onsuccess();
    });
    return request;
  }};
  const { api } = fixture([[primary,"invalid"]],indexedDB);
  const [restored] = await api.readDiaries();
  assert.equal(restored.id,"restored");
  assert.equal(restored.versions[0].title,"before");
  assert.deepEqual(txs,[["diaries","versions"]]);
});

test("an explicitly empty trash does not resurrect a stale mirrored entry", async () => {
  const { api } = fixture([[trashKey, "[]"]], { open() { throw Error("unexpected indexedDB call"); } });
  assert.equal((await api.readTrash([{id:"old"}])).length,0);
});
