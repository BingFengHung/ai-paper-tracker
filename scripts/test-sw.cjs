const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const source = readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
const current = "ai-papers-v2";
const peers = [
  "docsify-pwa-v3",
  "dsa21-%2Fdsa_21days_tutorial%2F-fixture-v1",
  "math21-%2Felementary_discrete_mathematics_tutorial%2F-fixture-v1",
  "ai-papers-v",
  "ai-papers-v1-other",
  "ai-papers-vnext",
  "other-ai-papers-v1",
];

function worker({ cacheNames = [], fetch, match } = {}) {
  const names = new Set(cacheNames);
  const handlers = new Map();
  const precached = [];
  const puts = [];
  let claimed = false;
  vm.runInNewContext(source, {
    URL,
    fetch,
    self: {
      addEventListener: (type, cb) => handlers.set(type, cb),
      skipWaiting() {},
      clients: { claim() { claimed = true; return Promise.resolve(); } },
    },
    caches: {
      keys: async () => [...names],
      delete: async (name) => names.delete(name),
      open: async (name) => {
        names.add(name);
        return {
          addAll: async (assets) => precached.push(...assets),
          put: async (request, response) => puts.push([request, response]),
        };
      },
      match: async (request) => match?.(request),
    },
  });
  async function trigger(type, event = {}) {
    let wait;
    handlers.get(type)({ ...event, waitUntil: (p) => { wait = p; },
      respondWith: (p) => { wait = p; } });
    return await wait;
  }
  return { trigger, names, precached, puts, isClaimed: () => claimed };
}

test("activation removes only obsolete numeric AI Paper Tracker cache versions", async () => {
  const w = worker({ cacheNames: ["ai-papers-v0", "ai-papers-v1", current, ...peers] });
  await w.trigger("activate");
  assert.deepEqual([...w.names], [current, ...peers]);
  assert.equal(w.isClaimed(), true);
  await w.trigger("activate");
  assert.deepEqual([...w.names], [current, ...peers]);
});

test("upgrade install pre-caches app shell without disturbing peer caches", async () => {
  const w = worker({ cacheNames: ["ai-papers-v1", ...peers] });
  await w.trigger("install");
  assert.deepEqual([...w.precached], ["./", "./index.html", "./app.js", "./style.css", "./manifest.json", "./icon.svg"]);
  assert.deepEqual([...w.names], ["ai-papers-v1", ...peers, current]);
  await w.trigger("activate");
  assert.deepEqual([...w.names], [...peers, current]);
});

test("paper feed remains network-first and falls back to cached data offline", async () => {
  const request = { url: "https://example.test/ai-paper-tracker/data/papers.json" };
  const cached = { data: "cached" };
  const clone = { data: "fresh clone" };
  const fresh = { clone: () => clone };
  const w = worker({ cacheNames: [current], fetch: async () => fresh, match: () => cached });
  assert.equal(await w.trigger("fetch", { request }), fresh);
  await Promise.resolve();
  assert.deepEqual(w.puts, [[request, clone]]);
  const offline = worker({ fetch: async () => { throw Error("offline"); }, match: () => cached });
  assert.equal(await offline.trigger("fetch", { request }), cached);
});

test("other cached app-shell assets remain cache-first", async () => {
  const cached = { data: "shell" };
  const w = worker({ fetch: async () => { throw Error("unexpected network"); }, match: () => cached });
  assert.equal(await w.trigger("fetch", { request: {url: "https://example.test/ai-paper-tracker/index.html"} }), cached);
});
